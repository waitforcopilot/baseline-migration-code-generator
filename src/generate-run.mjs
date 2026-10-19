/**
 * 生成编排：Spec 包 + 架构输入 → code-package。
 */

import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { PACKAGE_STATUS, PACKAGE_TYPES, PackageWriter, gitCommitOf, gitWorktreeDirty, makePackageId } from "./lib/package-shell.mjs";
import { readJson } from "./lib/redact.mjs";
import { SpecPackage } from "./input/spec-package.mjs";
import { architectureForPackage } from "./architecture.mjs";
import { emitRouteFile, headerGuardRules, refusalReasons } from "./adapters/nextjs-mysql/emit-route.mjs";
import { PAGE_LAYOUT, emitPageFile, pageFilePath } from "./adapters/nextjs-mysql/emit-page.mjs";
import {
  ENV_EXAMPLE,
  NEXT_CONFIG,
  NEXT_ENV_D_TS,
  TSCONFIG,
  dbModule,
  packageJson,
  routeFilePath,
} from "./adapters/nextjs-mysql/scaffold.mjs";
import { renderDelivery, renderHandoff } from "./delivery.mjs";

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PROJECT_VERSION = readJson(join(PROJECT_ROOT, "package.json")).version;

export function generate({ specRoot, architecture, outDir, now = new Date() }) {
  const input = new SpecPackage(specRoot);
  const problems = input.verifyFiles();
  if (problems.length > 0) {
    throw new Error(
      `spec package file references are inconsistent:\n${problems.map((p) => `  ${p.path}: ${p.problem}`).join("\n")}`,
    );
  }
  if (architecture.adapter_id !== "nextjs-route-handlers+mysql") {
    throw new Error(`no implemented adapter for ${architecture.adapter_id}`);
  }

  const writer = new PackageWriter({
    root: resolve(outDir),
    packageType: PACKAGE_TYPES.CODE,
    packageId: makePackageId("code", input.specManifest.collection_mode ?? "target", now),
    packageVersion: "1",
    producer: {
      project: "code-generator",
      version: PROJECT_VERSION,
      git_commit: gitCommitOf(PROJECT_ROOT),
      git_worktree_dirty: gitWorktreeDirty(PROJECT_ROOT),
    },
    inputs: [input.identity, { kind: "architecture-input", decided_by: architecture.decided_by, adapter_id: architecture.adapter_id }],
    now,
  });

  for (const gap of input.inheritedGaps) writer.addGap(gap);
  writer.writeJsonFile("architecture.json", architectureForPackage(architecture), "归一化后的架构输入（不含秘密）");

  const apiById = new Map(input.apiOperations.map((operation) => [operation.operation_id, operation]));
  const databaseOperations = input.databaseOperations;
  const mustRefuse = input.mustRefuse;

  // ---- 按 method+path 分组 ----
  const byRoute = new Map();
  const refused = [];
  for (const operation of databaseOperations) {
    const api = apiById.get(operation.operation_id);
    if (!api) {
      refused.push({ operation_id: operation.operation_id, reasons: ["Spec 里没有对应的 API 操作定义"] });
      continue;
    }
    if (mustRefuse.has(operation.operation_id)) {
      // Spec 自己的结论优先：即使本地检查看起来能生成，也必须拒绝。
      refused.push({
        operation_id: operation.operation_id,
        reasons: [
          `Spec 的 readiness.operations_must_be_refused 列出了该操作；` +
            `缺 ${operation.completeness?.missing_fields?.join(", ") ?? "未知"}`,
        ],
      });
      continue;
    }
    const key = `${api.method} ${api.path_template}`;
    if (!byRoute.has(key)) byRoute.set(key, { method: api.method, path: api.path_template, operations: [] });
    byRoute.get(key).operations.push(operation);
  }

  // API 里有、但数据库契约里完全没有的操作，也要如实拒绝。
  for (const api of input.apiOperations) {
    if (databaseOperations.some((operation) => operation.operation_id === api.operation_id)) continue;
    refused.push({ operation_id: api.operation_id, reasons: ["Spec 没有该操作的数据库契约，无法生成会真正查库的实现"] });
  }

  // ---- 生成工程 ----
  const implemented = [];
  const projectName = `generated-backend`;
  writer.writeFile("project/package.json", packageJson(projectName), "生成工程的依赖与脚本");
  writer.writeFile("project/tsconfig.json", TSCONFIG, "TypeScript 配置");
  writer.writeFile("project/next.config.ts", NEXT_CONFIG, "Next.js 配置（明确不做反向代理）");
  writer.writeFile("project/next-env.d.ts", NEXT_ENV_D_TS, "Next 类型引用");
  writer.writeFile("project/src/lib/db.ts", dbModule(architecture.database.env_var_names), "数据库连接与查询执行");
  writer.writeFile("project/.env.example", ENV_EXAMPLE(architecture.database.env_var_names), "环境变量样例（无凭据）");
  writer.writeFile(
    "project/.gitignore",
    "node_modules/\n.next/\n.env.local\n.env*.local\n",
    "生成工程的忽略清单：运行时产物与本地连接配置不进版本库",
  );

  for (const route of byRoute.values()) {
    // F-1：把「这条路由上有哪些形态被拒绝了」交给代码生成，让守卫能给出确切理由。
    const refusedOnThisRoute = refused.filter((entry) => {
      const api = apiById.get(entry.operation_id);
      return api && api.method === route.method && api.path_template === route.path;
    });
    const { source, refused: routeRefused } = emitRouteFile({
      method: route.method,
      operations: route.operations,
      apiById,
      refusedOperations: refusedOnThisRoute,
    });
    refused.push(...routeRefused);
    if (!source) continue;
    const relative = `project/${routeFilePath(route.path)}`;
    writer.writeFile(relative, source, `Route Handler：${route.method} ${route.path}`);
    for (const operation of route.operations) {
      if (routeRefused.some((entry) => entry.operation_id === operation.operation_id)) continue;
      implemented.push({
        operation_id: operation.operation_id,
        method: route.method,
        path_template: route.path,
        file: relative,
        spec_refs: {
          api_operation: `spec/api-operations.json#${operation.operation_id}`,
          database_operation: `spec/database-operations.json#${operation.operation_id}`,
        },
        statements: operation.statements.map((statement) => statement.parameterized_sql),
        tables: operation.allowed_tables,
      });
    }
  }

  // ---- 前端（G3）----
  let frontend = { requested_framework: null, generated: false, reason: "架构输入未要求前端。", deviations: [] };
  if (architecture.frontend) {
    if (!input.has("spec/components.json") || !input.has("spec/behaviors.json")) {
      frontend = {
        requested_framework: architecture.frontend.framework,
        generated: false,
        reason: "Spec 包里没有机器可读的 components.json / behaviors.json，无法生成前端。",
        deviations: [],
      };
    } else {
      // 图标原文按引用从 Spec 包里读出来交给生成器。
      const assetMarkup = new Map();
      for (const component of input.readJson("spec/components.json").components ?? []) {
        for (const control of component.controls ?? []) {
          const reference = control.icon_asset?.markup_ref;
          if (!reference || assetMarkup.has(reference) || !input.has(reference)) continue;
          assetMarkup.set(reference, input.readText(reference));
        }
      }
      const page = emitPageFile({
        assetMarkup,
        componentsSpec: input.readJson("spec/components.json"),
        behaviorsSpec: input.readJson("spec/behaviors.json"),
        apiOperations: input.apiOperations,
        implementedOperationIds: implemented.map((entry) => entry.operation_id),
        routePath: architecture.frontend.route_path,
      });
      if (page.source) {
        const relative = `project/${pageFilePath(architecture.frontend.route_path)}`;
        writer.writeFile(relative, page.source, `页面：${architecture.frontend.route_path}`);
        writer.writeFile("project/src/app/layout.tsx", PAGE_LAYOUT, "Next.js 根布局");
        frontend = {
          requested_framework: architecture.frontend.framework,
          generated: true,
          route_path: architecture.frontend.route_path,
          file: relative,
          driving_operation: page.driving_operation,
          data_endpoint: page.data_endpoint,
          reason: null,
          deviations: page.deviations,
        };
      } else {
        frontend = {
          requested_framework: architecture.frontend.framework,
          generated: false,
          reason: page.refusal,
          driving_operation: page.driving_operation,
          deviations: page.deviations,
        };
      }
    }
  }

  const implementationMap = {
    $schema: "baseline/code-package/implementation-map/v1",
    adapter_id: architecture.adapter_id,
    spec_package: input.identity,
    implemented,
    refused: dedupeRefusals(refused),
    frontend,
  };
  writer.writeJsonFile("implementation-map.json", implementationMap, "生成文件/接口与输入 Spec 的对应关系");

  for (const refusal of implementationMap.refused) {
    writer.addGap({
      id: `G-refused-${refusal.operation_id}`,
      what: `操作 ${refusal.operation_id} 未生成。`,
      why: refusal.reasons.join("；"),
      impact: refusalImpact(refusal.operation_id, apiById, implemented),
      owner_stage: refusalOwnerStage(refusal.reasons),
      blocking: false,
    });
  }
  // 单对象读形态的限制要如实进交付说明（非阻断，但不得被读成"已证明"）。
  const implementedIds = new Set(implemented.map((entry) => entry.operation_id));
  // 缺头守卫是生成器的保守取舍，不是 Spec 给出的行为 —— 每个带 header 绑定的已生成操作都要披露。
  for (const operation of databaseOperations) {
    if (!implementedIds.has(operation.operation_id)) continue;
    const rules = headerGuardRules(operation);
    if (rules.length === 0) continue;
    const headers = rules.map((rule) => rule.name);
    const integerHeaders = rules.filter((rule) => rule.integerLike).map((rule) => rule.name);
    writer.addGap({
      id: `G5-header-required-${operation.operation_id}`.slice(0, 120),
      what: `操作 ${operation.operation_id} 的生成路由要求请求头 ${headers.join(", ")} 非空。`,
      why:
        "Spec 未区分该 header 是请求头、会话派生还是常量；生成代码按请求头取值，该头缺失、为空、全空白或含逗号（多值拼接）时在执行 SQL 之前返回 400。" +
        (integerHeaders.length > 0
          ? `Spec 中 ${integerHeaders.join(", ")} 的观察值都是整数形态，因此还要求请求值整串匹配规范整数 /^(0|-?[1-9]\\d*)$/（无前导零、无 "+"、无 "-0"），否则 400。`
          : "") +
        "守卫对送入 SQL 的原值判断（不 trim）。这只是形态校验，不校验头值本身是否合法租户：形态合法的未观察取值（如 -1、7、超大整数）会查表后得到空结果或 501；是生成器的保守取舍，不是 Spec 观察到的行为。",
      impact: "对不带该头的调用方，生成路由可能比目标系统更严；是否应放宽取决于 Spec 补证。",
      owner_stage: "spec-analyzer / collector（补证 header 的来源）",
      blocking: false,
    });
  }
  for (const operation of databaseOperations) {
    const envelope = operation.response_envelope ?? {};
    if (!implementedIds.has(operation.operation_id) || (envelope.data_path ?? null) !== null || envelope.payload_kind !== "object") continue;
    writer.addGap({
      id: `G5-object-read-evidence-${operation.operation_id}`.slice(0, 120),
      what: `单对象读 ${operation.operation_id} 的响应根形态证据偏弱。`,
      why:
        `response_envelope.data_path 为 ${JSON.stringify(envelope.data_path ?? null)}（${envelope.evidence_level ?? "NOT_PROVEN"}）；` +
        `生成依据是 payload_path=${JSON.stringify(envelope.payload_path)} 的证据等级 ${envelope.payload_evidence_level}（DERIVED 为由响应样本推出，非直接断言）；` +
        `信封常量取自 ${envelope.constants_evidence?.sample_count ?? "未知"} 个样本，不能断言恒定。` +
        "header 绑定无法区分是请求头、会话派生还是常量，生成代码按请求头取值，缺失、为空、多值（含逗号）或（观察值为整数形态时）非规范整数（无前导零）时 400，守卫对送入 SQL 的原值判断，仅校验形态、不校验头值本身（形态合法的未观察取值会查表后得到空结果或 501），未当常量。",
      impact: "按 id 读取在样本范围内成立；其他数据形态下的响应结构未验证。",
      owner_stage: "spec-analyzer / collector（补采多样本）",
      blocking: false,
    });
    for (const limit of operation.behavior_limits ?? []) {
      if (limit.kind !== "no_absence_response_observed") continue;
      writer.addGap({
        id: `G5-absence-response-${operation.operation_id}`.slice(0, 120),
        what: `操作 ${operation.operation_id} 缺失行时的响应没有观察（${limit.evidence_level}）。`,
        why: limit.detail,
        impact: "生成代码在查不到行时返回 501 + NOT_PROVEN 说明，而不是编造的业务响应；真实目标的缺失行响应未知。",
        owner_stage: "collector（补采不存在 id 的响应）/ spec-analyzer",
        blocking: false,
      });
    }
  }
  if (architecture.frontend && !frontend.generated) {
    writer.addGap({
      id: "G3-frontend-not-generated",
      what: `架构输入要求 ${architecture.frontend.framework} 前端，但本次没有生成页面。`,
      why: frontend.reason,
      impact: "交付物只有后端；前后端联通验证无法在本包内完成。",
      owner_stage: "spec-analyzer（证据不足）/ code-generator",
      blocking: true,
    });
  }
  for (const deviation of frontend.deviations ?? []) {
    if (deviation.kind === "semantic_name_missing") continue;
    writer.addGap({
      id: `G3-${deviation.kind}-${deviation.component_id ?? "page"}-${deviation.control_index ?? deviation.text ?? ""}`.slice(0, 90),
      what: `前端偏差（${deviation.kind}）：${deviation.control_identity ?? deviation.text ?? deviation.component_id}`,
      why: deviation.note,
      impact: "页面在这一处没有还原目标的行为/内容。",
      owner_stage: "collector（补采）/ spec-analyzer（补证据）",
      blocking: false,
    });
  }
  if (implemented.length === 0) {
    writer.addGap({
      id: "G4-no-operation-implemented",
      what: "没有任何操作被生成。",
      why: "Spec 里所有操作都缺必需契约或被 readiness 明确要求拒绝。",
      impact: "生成工程没有可用接口，不构成交付。",
      owner_stage: "spec-analyzer / collector",
      blocking: true,
    });
  }

  return { writer, input, implementationMap, architecture };
}

export function seal({ writer, input, implementationMap, architecture, validation, status }) {
  // F-6：构建会改写交付目录里的文件，必须在封包**之前**按实物重新核验登记。
  const integrity = writer.refreshRegisteredFiles();
  validation.package_integrity = {
    refreshed_after_build: integrity.refreshed,
    missing_after_build: integrity.missing,
    note:
      integrity.refreshed.length === 0 && integrity.missing.length === 0
        ? "封包前重新核验：所有登记文件与磁盘实物一致。"
        : "封包前重新核验：按实物刷新了登记信息（构建过程改写了部分文件）。",
  };
  if (integrity.missing.length > 0) {
    writer.addGap({
      id: "G6-registered-file-missing",
      what: `${integrity.missing.length} 个已登记文件在封包时不存在：${integrity.missing.join(", ")}`,
      why: "生成后到封包之间文件被删除或移动。",
      impact: "交付清单与实物不一致。",
      owner_stage: "code-generator",
      blocking: true,
    });
  }
  writer.writeJsonFile("validation/results.json", validation, "实际构建/路由/查询验证结果");
  writer.writeFile(
    "DELIVERY.md",
    renderDelivery({ writer, implementationMap, architecture, validation }),
    "依赖、配置、启动、缺口与风险",
  );
  return writer.seal({
    status: status ?? (writer.blockingGaps.length > 0 ? PACKAGE_STATUS.BLOCKED : PACKAGE_STATUS.COMPLETE),
    handoffMarkdown: renderHandoff({ writer, input, implementationMap, architecture, validation }),
    extra: { adapter_id: architecture.adapter_id, implementation_map_ref: "implementation-map.json" },
  });
}

/**
 * 拒绝原因里含"未实现"的是生成器自己的限制（transform/参数来源/组装形态），责任在 code-generator；
 * 其余（Spec 绑定不完整、证据不足、readiness 要求拒绝）在上游。两类并存时两边都写。
 */
export function refusalOwnerStage(reasons) {
  const generatorSide = reasons.filter((reason) => reason.includes("未实现"));
  if (generatorSide.length === 0) return "spec-analyzer / collector（按 Spec 缺口的 owner_stage）";
  if (generatorSide.length === reasons.length) return "code-generator（生成器未实现该形态）";
  return "code-generator（未实现部分）/ spec-analyzer / collector（Spec 缺口部分）";
}

/** 同方法同路径有已生成形态 → 共享路由对该形态返回 501 且不执行 SQL；否则不能断言 404。 */
export function refusalImpact(operationId, apiById, implemented) {
  const api = apiById.get(operationId);
  if (!api) return "Spec 里没有对应的 API 定义；生成工程中无该接口，不会有假数据。";
  const sharesRoute = implemented.some((entry) => entry.method === api.method && entry.path_template === api.path_template);
  if (sharesRoute) {
    return `该形态没有独立实现；同方法同路径（${api.method} ${api.path_template}）上有其它已生成形态，请求落入共享路由，在执行任何 SQL 之前返回 501 并附拒绝理由，不会得到假数据。`;
  }
  const samePathOtherMethod = implemented.some((entry) => entry.path_template === api.path_template);
  return samePathOtherMethod
    ? `该方法与路径（${api.method} ${api.path_template}）没有 handler；同路径其它方法已有路由，本方法的应答由框架决定（状态码未在本包验证），不会得到假数据。`
    : `该路径（${api.path_template}）在生成工程里没有路由，调用方得到 404，而不是假数据。`;
}

function dedupeRefusals(refusals) {
  const merged = new Map();
  for (const refusal of refusals) {
    if (!merged.has(refusal.operation_id)) merged.set(refusal.operation_id, { operation_id: refusal.operation_id, reasons: [] });
    merged.get(refusal.operation_id).reasons.push(...refusal.reasons);
  }
  for (const entry of merged.values()) entry.reasons = [...new Set(entry.reasons)];
  return [...merged.values()].sort((a, b) => a.operation_id.localeCompare(b.operation_id));
}

export { refusalReasons };
