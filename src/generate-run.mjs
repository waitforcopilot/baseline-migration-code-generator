/**
 * 生成编排：Spec 包 + 架构输入 → code-package。
 */

import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

import { PACKAGE_STATUS, PACKAGE_TYPES, PackageWriter, gitCommitOf, gitWorktreeDirty, makePackageId } from "./lib/package-shell.mjs";
import { readJson } from "./lib/redact.mjs";
import { SpecPackage } from "./input/spec-package.mjs";
import { architectureForPackage } from "./architecture.mjs";
import { DEFAULT_LIST_MAX_ELEMENTS, bodyFieldPlan, emitRouteFile, headerGuardRules, isNestedConstantPath, isReferenceExistenceRead, refusalReasons, statementAppliesPlan, withoutInternalReads } from "./adapters/nextjs-mysql/emit-route.mjs";
import { PAGE_LAYOUT, emitPageFile, pageFilePath } from "./adapters/nextjs-mysql/emit-page.mjs";
import { detectDetailLink, emitFunctionalPage } from "./adapters/nextjs-mysql/emit-functional-page.mjs";
import {
  CLOCK_MODULE,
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

  // 列声明（database-schema）：用来校验 body 字符串字段的长度。没有则不校验，并在 G5-write-route 缺口里写明。
  const columnSchema = new Map();
  if (input.has("spec/database-schema.json")) {
    for (const table of input.readJson("spec/database-schema.json").tables ?? []) {
      for (const column of table.column_declarations ?? []) {
        columnSchema.set(`${String(table.table_name).toLowerCase()}.${String(column.column_name).toLowerCase()}`, column);
      }
    }
  }

  // ---- 生成工程 ----
  const implemented = [];
  const projectName = `generated-backend`;
  writer.writeFile("project/package.json", packageJson(projectName), "生成工程的依赖与脚本");
  writer.writeFile("project/tsconfig.json", TSCONFIG, "TypeScript 配置");
  writer.writeFile("project/next.config.ts", NEXT_CONFIG, "Next.js 配置（明确不做反向代理）");
  writer.writeFile("project/next-env.d.ts", NEXT_ENV_D_TS, "Next 类型引用");
  writer.writeFile("project/src/lib/clock.ts", CLOCK_MODULE, "服务器时钟（server_now 的唯一来源，可在测试中替换）");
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
      session: architecture.session,
      columnSchema,
      listMaxElements: architecture.list_limits?.max_elements,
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
        // 只列实际生成的语句；被省略的内部读不在其中（见 G5-write-route 缺口）。
        statements: withoutInternalReads(operation).operation.statements.map((statement) => statement.parameterized_sql),
        tables: operation.allowed_tables,
      });
    }
  }

  // ---- 前端（G3）----
  let frontend = { requested_framework: null, generated: false, reason: "架构输入未要求前端。", deviations: [] };
  if (architecture.frontend) {
    if (architecture.frontend.mode === "functional") {
      // 功能性页面：由已生成的后端操作派生，不依赖视觉组件 Spec 的列绑定（components.json 只用于取列头文案，可缺）。
      const pageInputs = {
        apiOperations: input.apiOperations,
        databaseOperations,
        implementedOperationIds: implemented.map((entry) => entry.operation_id),
        componentsSpec: input.has("spec/components.json") ? input.readJson("spec/components.json") : null,
        requestHeaderOverrides: architecture.frontend.request_headers ?? {},
        sessionHeader: architecture.session?.user_id?.header ?? null,
      };
      let page = emitFunctionalPage({ ...pageInputs, routePath: architecture.frontend.route_path });
      // 一页多张列表的主从关联（如字典类型 → 字典数据）：检测到唯一关联时，主页面每行带链接，从表生成为子页面。
      let detail = null;
      if (page.source) {
        const link = detectDetailLink({
          ...pageInputs,
          mainOperationId: page.driving_operation,
          readSample: (reference) => (input.has(reference) ? input.readJson(reference) : null),
        });
        if (link) {
          const segments = link.pathTemplate.split("/").filter(Boolean);
          const detailRoute = `${architecture.frontend.route_path.replace(/\/$/, "")}/${segments[segments.length - 2] ?? "detail"}`;
          const detailPage = emitFunctionalPage({ ...pageInputs, routePath: detailRoute, scope: { pathTemplate: link.pathTemplate, linkParam: link.linkParam } });
          if (detailPage.source) {
            page = emitFunctionalPage({ ...pageInputs, routePath: architecture.frontend.route_path, detailLink: { route: detailRoute, field: link.field, param: link.linkParam, label: `查看 ${segments[segments.length - 2] ?? "从表"}` } });
            const detailRelative = `project/${pageFilePath(detailRoute)}`;
            writer.writeFile(detailRelative, detailPage.source, `功能性页面（从表）：${detailRoute}`);
            detail = { route_path: detailRoute, file: detailRelative, driving_operation: detailPage.driving_operation, link, controls: detailPage.controls, deviations: detailPage.deviations };
            writer.addGap({
              id: "G3-functional-detail-page",
              what: `主从页面：主列表每行“${link.field}”的值作为从表 ${link.pathTemplate} 的查询参数 ${link.linkParam}，从表生成为子页面 ${detailRoute}（主页面行链接打开）。`,
              why: "关联依据是取值相等（DERIVED）：从表只带一个等值查询参数的请求形状里，该参数观察到的值出现在主列表响应样本的该字段里，且这样的组合唯一；不是外键证明。原页面是同一屏左右两表、点行联动，生成页改为跳转子页面（样式不求还原）。",
              impact: "从表页面只在地址带有关联参数时发请求；没有采集到的从表形状（例如不带关联参数的全量列表）不提供。",
              owner_stage: "code-generator（页面形态）/ spec-analyzer（补证关联）",
              blocking: false,
            });
          }
        }
      }
      if (page.source) {
        const relative = `project/${pageFilePath(architecture.frontend.route_path)}`;
        writer.writeFile(relative, page.source, `功能性页面：${architecture.frontend.route_path}`);
        writer.writeFile("project/src/app/layout.tsx", PAGE_LAYOUT, "Next.js 根布局");
        frontend = {
          requested_framework: architecture.frontend.framework,
          mode: "functional",
          generated: true,
          route_path: architecture.frontend.route_path,
          file: relative,
          driving_operation: page.driving_operation,
          data_endpoint: page.data_endpoint,
          request_headers: page.request_headers,
          controls: page.controls,
          reason: null,
          deviations: page.deviations,
          ...(detail ? { detail_pages: [detail] } : {}),
        };
      } else {
        frontend = {
          requested_framework: architecture.frontend.framework,
          mode: "functional",
          generated: false,
          reason: page.refusal,
          driving_operation: page.driving_operation,
          deviations: page.deviations,
        };
      }
    } else if (!input.has("spec/components.json") || !input.has("spec/behaviors.json")) {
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
        databaseOperations,
        requestHeaderOverrides: architecture.frontend.request_headers ?? {},
        sessionHeader: architecture.session?.user_id?.header ?? null,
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
          request_headers: page.request_headers,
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
  for (const rawOperation of databaseOperations) {
    if (!implementedIds.has(rawOperation.operation_id)) continue;
    const { operation, skipped: skippedReads } = withoutInternalReads(rawOperation);
    const bindings = operation.parameter_bindings ?? [];
    const statements = operation.statements ?? [];
    const sessionBindings = bindings.filter((binding) => binding.source === "session");
    if (sessionBindings.length > 0) {
      const header = architecture.session?.user_id?.header;
      writer.addGap({
        id: `G5-session-source-${operation.operation_id}`.slice(0, 120),
        what: `操作 ${operation.operation_id} 的会话用户（${[...new Set(sessionBindings.map((binding) => binding.source_path))].join(", ")}）取自架构声明的请求头 ${header}。`,
        why:
          "会话来源由项目组架构输入声明，不是 Spec 观察到的；Spec 只观察到一个会话，无法区分“常量”与“会话派生”（only_one_session_observed_constant_and_session_derived_indistinguishable），且没有可用的观察值。" +
          "生成代码要求调用方带该头，缺失、为空、全空白或含逗号（多值）时在执行 SQL 之前返回 400；不校验头值本身是否合法用户。",
        impact: "没有认证中间件校验该头：调用方可以任意声明会话用户，写入 creator/updater 的值就是该头的值。",
        owner_stage: "项目组架构（认证方案）/ spec-analyzer / collector（补证会话来源）",
        blocking: false,
      });
    }
    if (statements.some((statement) => /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(statement.parameterized_sql ?? ""))) {
      const flag = (operation.response_derived_mappings ?? []).find((mapping) => mapping.source === "success_flag_constant");
      const serverNow = bindings.find((binding) => binding.transform === "server_now");
      const inTransaction = operation.transaction?.mode === "single_transaction";
      const hasInsertOnly = statements.some((statement) => /^\s*(INSERT|REPLACE)\b/i.test(statement.parameterized_sql ?? "")) && !statements.some((statement) => /^\s*(UPDATE|DELETE)\b/i.test(statement.parameterized_sql ?? ""));
      const referenceReads = hasInsertOnly ? statements.filter((statement) => statement.role === "read_before_write_role_unknown" && isReferenceExistenceRead(operation, statement)) : [];
      if (referenceReads.length > 0) {
        writer.addGap({
          id: `G5-reference-check-direction-${operation.operation_id}`.slice(0, 120),
          what: `写操作 ${operation.operation_id} 的写前读取 #${referenceReads.map((statement) => statement.order).join(", #")} 被当作“引用的对象必须存在”的检查。`,
          why: "读的表不是本操作写的表，WHERE 的值正是 INSERT 写进某列的同一个请求字段（DERIVED）；Spec 只观察到读完之后继续写，没有观察读不到行时的响应，也没有观察结果集是否有行，所以“有行才继续”是推断，不是已证明的业务规则。生成代码：读到行才继续，读不到返回 501（NOT_PROVEN）且不执行写语句。",
          impact: "若原系统这条读其实是别表上的重名检查（命中就拒绝），方向会反：生成代码在“引用的对象存在”时写入，而原系统会拒绝。",
          owner_stage: "spec-analyzer（补证读取结果）/ collector（补采读不到行的分支）",
          blocking: false,
        });
      }
      const hasPreRead = statements.some((statement) => !/^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(statement.parameterized_sql ?? ""));
      const uncheckedFields = [...bodyFieldPlan(operation, columnSchema)].filter(([, info]) => info.lengthUnchecked).map(([path]) => path);
      writer.addGap({
        id: `G5-write-route-${operation.operation_id}`.slice(0, 120),
        what: `写操作 ${operation.operation_id} 的生成路由只做了有限验证。`,
        why:
          "写路径仅在本机 MySQL 8.4 上验证，没有并发、回滚、失败路径的观察；Spec 的事务模式为 " +
          `${operation.transaction?.mode ?? "未知"}（${operation.transaction?.evidence_level ?? "NOT_PROVEN"}），` +
          (inTransaction
            ? "生成代码把本次命中的全部语句（含写前读）放进同一连接的同一事务：成功 commit，任一语句抛错 rollback 并返回 500，写前读未命中的 501 守卫在写入前回滚（请求形态与数组长度校验在取连接之前，不占用连接）；" +
              "事务包装有观察支持（原系统 SET autocommit=0 … commit），但语句中途失败时原系统是否回滚未观察（NOT_PROVEN），隔离级别、写前读与写的锁行为、并发未验证；"
            : operation.transaction?.mode === "autocommit_each_statement"
              ? "生成代码逐条自动提交、不加事务，与 Spec 观察一致；"
              : "Spec 未给出可识别的事务模式，生成代码逐条自动提交、不加事务（事务行为 NOT_PROVEN）；") +
          (hasPreRead
            ? "未观察到的错误响应（对象不存在、参数非法、重复提交、权限不足）为 NOT_PROVEN：写前读取（角色未证明）无行时返回 501 且不执行写语句，" +
              "该读取带 deleted = 0，所以已软删的行也按“不存在”处理；"
            : "本操作没有写前读取；未观察到的错误响应（参数非法、重复提交、权限不足）为 NOT_PROVEN：") +
          (bindings.some((binding) => binding.transform === "last_insert_id_of_statement")
            ? "多 INSERT 操作：先执行主 INSERT，取其 insertId 作为后续 INSERT 的外键占位符值并作为响应 data；" +
              (inTransaction
                ? "各语句在同一事务里，中途某条失败时回滚此前写入（回滚行为在原系统中未观察，NOT_PROVEN）；"
                : "各语句逐条自动提交、不在事务里，中途某条失败会留下已写入的半截数据（失败路径未采集，NOT_PROVEN）；") +
              "insertId 来源于值与回读的推导（DERIVED），不是已证明的外键约束；"
            : "") +
          (bindings.some((binding) => binding.transform === "comma_list_to_in_list")
            ? "批量（列表参数）操作：写前读取行数必须等于请求元素数才执行写语句；部分存在时目标行为未观察，不做部分写，返回 501。"
            : "") +
          (statementAppliesPlan(operation)
            ? "数组长度只在观察到的长度集合内支持（" +
              [...statementAppliesPlan(operation).arrays].map(([path, all]) => `${path}: ${JSON.stringify(all)}`).join("；") +
              "），其它长度返回 501（NOT_PROVEN，不外推）；带 applies_when 的语句只在请求体数组长度属于其观察长度时执行；"
            : "") +
          (skippedReads.size > 0
            ? `内部读 ${[...skippedReads.keys()].map((order) => `read_after_write #${order}`).join("、")} 未执行——其结果不影响响应与后续写入（result_assembly、响应映射、后续绑定均未引用），未采集到的读副作用 NOT_PROVEN；`
            : "") +
          "非法输入（缺字段、非标量、时间戳不是 DATETIME 范围内的有限整数、超过列长度的字符串）返回 400 且不执行 SQL。" +
          (uncheckedFields.length > 0
            ? `字段 ${uncheckedFields.join(", ")} 未校验长度（Spec/DDL 取不到列长度），超长由数据库 STRICT 模式拒绝，表现为 500。`
            : "") +
          (flag ? `成功响应 data=${JSON.stringify(flag.value)} 来自 ${flag.sample_count ?? "未知"} 个成功样本（${flag.evidence_level}），不能断言恒定。` : "") +
          (serverNow
            ? `server_now 取生成服务器当前时刻，按数据库墙钟 UTC${Number(serverNow.transform_args.db_wall_clock_utc_offset_minutes) >= 0 ? "+" : ""}${serverNow.transform_args.db_wall_clock_utc_offset_minutes} 分钟格式化（${serverNow.transform_args.utc_offset_evidence_level ?? "未知"}，推导而非直接读取），时钟来源（应用/数据库）Spec 无法区分。` +
              "按 literal_precision=millisecond_as_observed 发毫秒字面量；列没有小数秒时，MySQL 对毫秒字面量按列精度舍入，落库时间可能比数据库时钟晚至多约 1 秒（body 里的毫秒时间戳同理）。"
            : ""),
        impact: "写路径不得视为已验收；真实目标库的并发、失败与回滚行为未知。",
        owner_stage: "collector（补采失败路径与并发）/ spec-analyzer",
        blocking: false,
      });
    }
    const listBindings = bindings.filter((binding) => binding.transform === "comma_list_to_in_list");
    if (listBindings.length > 0) {
      const first = listBindings[0];
      const max = architecture.list_limits?.max_elements ?? DEFAULT_LIST_MAX_ELEMENTS;
      writer.addGap({
        id: `G5-list-param-${operation.operation_id}`.slice(0, 120),
        what: `操作 ${operation.operation_id} 的列表参数 ${[...new Set(listBindings.map((binding) => binding.source_path))].join(", ")}（comma_list_to_in_list）。`,
        why:
          `Spec 只观察到一次、长度 ${first.observed_length ?? "未知"} 的列表（${(first.limits ?? []).join(", ")}）；元素类型沿用被绑定列的类型（整数列 → 规范整数）。` +
          `元素个数上限 ${max} 是生成器的保守取值${architecture.list_limits ? "（架构输入 list_limits.max_elements）" : ""}，不是目标行为。` +
          "缺参数、空串、空元素、非规范整数、重复元素、超上限都在 SQL 之前返回 400——这些都是生成器的取舍，目标行为未观察（NOT_PROVEN）。" +
          "写前读取返回的行数必须等于请求元素数才继续写；0 行或部分存在（部分不存在/已删）都返回 501 且不执行写语句，不做部分写。",
        impact: "与目标在空/重复/超长/部分存在时的行为可能不同；未观察一律不假装一致。",
        owner_stage: "collector（补采列表参数的边界）/ spec-analyzer",
        blocking: false,
      });
    }
    const nestedConstantPaths = Object.keys(operation.response_envelope?.constants ?? {}).filter(isNestedConstantPath);
    if (nestedConstantPaths.length > 0) {
      writer.addGap({
        id: `G3-nested-constant-not-emitted-${operation.operation_id}`.slice(0, 120),
        what: `操作 ${operation.operation_id} 的 Spec 记录了嵌套路径常量：${nestedConstantPaths.join(", ")}。`,
        why: "这些常量来自有限次观察，不能断言恒定，也不是由数据库行映射得到的字段；生成器只输出顶层信封常量（如 code、msg），嵌套路径常量不写入响应。",
        impact: "生成的响应不包含这些字段；若目标响应确有这些字段，需要补采多样本或在 Spec 中给出映射。",
        owner_stage: "spec-analyzer / collector（补采多样本）",
        blocking: false,
      });
    }
    const repeated = new Map();
    for (const binding of bindings.filter((entry) => entry.source === "query")) {
      const key = `${binding.statement_order ?? "any"}:${binding.source_path}`;
      repeated.set(key, (repeated.get(key) ?? 0) + 1);
    }
    const repeatedPaths = [...new Set([...repeated].filter(([, count]) => count > 1).map(([key]) => key.split(":").slice(1).join(":")))];
    if (repeatedPaths.length > 0) {
      writer.addGap({
        id: `G5-repeated-query-${operation.operation_id}`.slice(0, 120),
        what: `操作 ${operation.operation_id} 的同名多值 query 参数 ${repeatedPaths.join(", ")}。`,
        why:
          "按请求里的出现顺序与 SQL 里占位符的出现顺序一一绑定（如 BETWEEN 的起、止）；只在一个观察样本里成立，值的数量固定为观察到的个数，多或少都在 SQL 之前返回 501。" +
          "iso8601_to_mysql_datetime 仅实现 Spec 观察到的 naive_wall_clock 形态，严格要求 YYYY-MM-DD HH:mm:ss，不接受 T/Z/偏移或仅日期。",
        impact: "格式非法（带时区、仅日期等）返回 400；格式合法但起止对调时按请求顺序查询（通常得到空结果），不做交换或校验。",
        owner_stage: "collector（补采其它格式）/ spec-analyzer",
        blocking: false,
      });
    }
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
      id: deviation.gap_id ?? `G3-${deviation.kind}-${deviation.component_id ?? "page"}-${deviation.control_index ?? deviation.text ?? ""}`.slice(0, 90),
      what: `前端偏差（${deviation.kind}）：${deviation.control_identity ?? deviation.text ?? deviation.component_id}`,
      why: deviation.note,
      impact: deviation.impact ?? "页面在这一处没有还原目标的行为/内容。",
      owner_stage: deviation.owner_stage ?? (deviation.gap_id ? "项目组架构（前端请求配置）/ spec-analyzer（补证 header 来源）" : "collector（补采）/ spec-analyzer（补证据）"),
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
  const owners = new Set();
  for (const reason of reasons) {
    if (reason.includes("架构未声明")) owners.add("项目组架构输入（未声明会话来源）");
    else if (reason.includes("未实现")) owners.add("code-generator（生成器未实现该形态）");
    else owners.add("spec-analyzer / collector（按 Spec 缺口的 owner_stage）");
  }
  const list = [...owners];
  if (list.length === 1) return list[0];
  // 保持旧文案：生成器未实现与 Spec 缺口并存
  const generator = list.includes("code-generator（生成器未实现该形态）");
  const rest = list.filter((owner) => !owner.startsWith("code-generator"));
  return generator ? `code-generator（未实现部分）/ ${rest.join(" / ")}` : rest.join(" / ");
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
