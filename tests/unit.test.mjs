/**
 * code-generator 契约测试。不需要数据库、不需要网络、不需要兄弟仓库源码。
 *
 * 用例来源：
 *   - 参数绑定、结果组装、拒绝生成：旧 tests/spec-assets.test.mjs 中生成器相关的断言。
 *   - `replaceNamedSqlParameters` 的引号感知：旧 generate-backend-from-spec.mjs 的语义。
 *   - 架构输入拒绝、readiness 遵从、只读输入：本项目新增（README G1/G2/G6）。
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";

import { ADAPTERS, loadArchitecture } from "../src/architecture.mjs";
import { emitRouteFile, refusalReasons, replaceNamedSqlParameters } from "../src/adapters/nextjs-mysql/emit-route.mjs";
import { generate, seal } from "../src/generate-run.mjs";
import { assertNoApiProxy, summarizeValidation } from "../src/validation/verify.mjs";
import { emitPageFile } from "../src/adapters/nextjs-mysql/emit-page.mjs";
import { routeFilePath } from "../src/adapters/nextjs-mysql/scaffold.mjs";

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE_SPEC = join(PROJECT_ROOT, "tests", "fixtures", "spec-package");

function scratch() {
  return mkdtempSync(join(tmpdir(), "codegen-test-"));
}

test("SQL 占位符替换是引号感知的：字符串里的 :name 不是参数", () => {
  const seen = [];
  const out = replaceNamedSqlParameters("SELECT ':notaparam' AS a, `c:x` FROM t WHERE k = :query_k", (name) => {
    seen.push(name);
    return "?";
  });
  assert.deepEqual(seen, ["query_k"]);
  assert.equal(out, "SELECT ':notaparam' AS a, `c:x` FROM t WHERE k = ?");
});

test("路由文件路径由 path_template 推导", () => {
  assert.equal(routeFilePath("/api/article/page"), "src/app/api/article/page/route.ts");
});

test("拒绝生成：绑定不完整、未知 transform、未消解歧义都必须拒绝", () => {
  assert.deepEqual(
    refusalReasons({ completeness: { binding_complete: true }, parameter_bindings: [], response_mappings: [] }),
    [],
  );
  const incomplete = refusalReasons({ completeness: { binding_complete: false, missing_fields: ["response_mappings"] } });
  assert.match(incomplete[0], /绑定不完整/);
  const unknownTransform = refusalReasons({
    completeness: { binding_complete: true },
    parameter_bindings: [{ source: "query", source_path: "x", transform: "magic_transform" }],
    response_mappings: [],
  });
  assert.ok(unknownTransform.some((reason) => /magic_transform/.test(reason)));
  const ambiguous = refusalReasons({
    completeness: { binding_complete: true },
    parameter_bindings: [],
    response_mappings: [],
    ambiguous_response_mappings: [{ source_column: "a" }],
  });
  assert.ok(ambiguous.some((reason) => /歧义/.test(reason)));
});

test("拒绝生成的操作不会产出任何兜底代码", () => {
  const { source, refused } = emitRouteFile({
    method: "GET",
    operations: [
      {
        operation_id: "bad",
        completeness: { binding_complete: false, missing_fields: ["response_mappings"] },
        statements: [],
        parameter_bindings: [],
        response_mappings: [],
      },
    ],
    apiById: new Map([["bad", { method: "GET", path_template: "/api/bad", request: { parameters: [] } }]]),
  });
  assert.equal(source, null);
  assert.equal(refused.length, 1);
  assert.equal(refused[0].operation_id, "bad");
});

test("LIMIT/OFFSET 绑定预先算好的数字，且 page_base 来自 Spec 而不是生成器", () => {
  const operation = {
    operation_id: "list",
    completeness: { binding_complete: true },
    statements: [
      {
        order: 0,
        parameterized_sql: "SELECT id, view_count FROM t WHERE s = :query_s LIMIT :query_pageSize OFFSET :query_pageNo_offset",
      },
    ],
    parameter_bindings: [
      { source: "query", source_path: "s", placeholder: "query_s" },
      { source: "query", source_path: "pageSize", placeholder: "query_pageSize" },
      {
        source: "query",
        source_path: "pageNo",
        placeholder: "query_pageNo_offset",
        transform: "page_offset",
        transform_args: { page_base: 0 },
      },
    ],
    response_mappings: [
      { statement_order: 0, source_column: "id", target_json_path: "data.list[].id", transform: "identity" },
      { statement_order: 0, source_column: "view_count", target_json_path: "data.list[].viewCount", transform: "snake_case_to_camel_case" },
    ],
    response_envelope: { data_path: "data.list", constants: { code: 0 } },
    result_assembly: { root_statement_order: 0 },
    pagination: { total_source: null },
  };
  const { source, refused } = emitRouteFile({
    method: "GET",
    operations: [operation],
    apiById: new Map([["list", { method: "GET", path_template: "/api/list", request: { parameters: [] } }]]),
  });
  assert.deepEqual(refused, []);
  // page_base 0 来自 Spec 的 transform_args，不是生成器写死的 1。
  assert.match(source, /const offset = \(page - 0\) \* pageSize;/);
  assert.match(source, /LIMIT \? OFFSET \?/);
  assert.match(source, /\[url\.searchParams\.get\("s"\), pageSize, offset\]/);
  assert.match(source, /"viewCount": row\["view_count"\]/);
  assert.match(source, /"code": 0/);
  // 不做反向代理，不引外部 host。
  assert.ok(!/fetch\(/.test(source));
});

test("datetime → epoch 的响应侧 transform 生成真实转换代码", () => {
  const { source } = emitRouteFile({
    method: "GET",
    operations: [
      {
        operation_id: "d",
        completeness: { binding_complete: true },
        statements: [{ order: 0, parameterized_sql: "SELECT create_time FROM t" }],
        parameter_bindings: [],
        response_mappings: [
          { statement_order: 0, source_column: "create_time", target_json_path: "data.list[].createTime", transform: "mysql_datetime_to_epoch_ms", transform_args: { utc_offset_minutes: 480 } },
        ],
        response_envelope: { data_path: "data.list", constants: {} },
        result_assembly: { root_statement_order: 0 },
        pagination: { total_source: null },
      },
    ],
    apiById: new Map([["d", { method: "GET", path_template: "/api/d", request: { parameters: [] } }]]),
  });
  assert.match(source, /new Date\(String\(row\["create_time"\]\)\.replace\(" ", "T"\) \+ "Z"\)\.getTime\(\) - 480 \* 60000/);
});

test("架构输入：$schema、必填项、不支持的技术栈都显式拒绝，不回退默认栈", () => {
  const dir = scratch();
  const write = (value) => {
    const path = join(dir, "arch.json");
    writeFileSync(path, JSON.stringify(value));
    return path;
  };
  const valid = {
    $schema: "baseline/code-generator/architecture/v1",
    decided_by: "团队",
    backend: { language: "typescript", framework: "next", api_style: "route-handlers" },
    database: { engine: "mysql", driver: "mysql2" },
  };
  assert.equal(loadArchitecture(write(valid)).adapter_id, "nextjs-route-handlers+mysql");
  assert.throws(() => loadArchitecture(write({ ...valid, $schema: "other" })), /unsupported \$schema/);
  assert.throws(() => loadArchitecture(write({ ...valid, decided_by: "" })), /decided_by is required/);
  assert.throws(
    () => loadArchitecture(write({ ...valid, backend: { language: "java", framework: "spring-boot", api_style: "rest" } })),
    /no implemented adapter/,
  );
  // 未实现的技术栈不能因为"差不多"而复用适配器。
  assert.throws(
    () => loadArchitecture(write({ ...valid, database: { engine: "postgres", driver: "pg" } })),
    /no implemented adapter/,
  );
  assert.deepEqual(Object.keys(ADAPTERS), ["nextjs-route-handlers+mysql"]);
  rmSync(dir, { recursive: true, force: true });
});

test("反向代理静态检查能抓到 rewrites", () => {
  const dir = scratch();
  writeFileSync(join(dir, "next.config.ts"), "export default { async rewrites() { return []; } };");
  const result = assertNoApiProxy(dir);
  assert.equal(result.passed, false);
  assert.equal(result.findings.length, 1);
  rmSync(dir, { recursive: true, force: true });
});

const specFixtureAvailable = existsSync(join(FIXTURE_SPEC, "manifest.json"));

test("生成：遵从 Spec 的 readiness；被要求拒绝的操作不生成", { skip: specFixtureAvailable ? false : "缺少 tests/fixtures/spec-package 夹具" }, () => {
  const dir = scratch();
  // 在**副本**上把一个操作标成"必须拒绝"，直接验证生成器是否遵从 readiness。
  // 不依赖夹具本身恰好有被拒绝的操作 —— 夹具证据变全了之后那个前提就没了。
  const spec = join(dir, "spec");
  cpSync(FIXTURE_SPEC, spec, { recursive: true });
  const manifestPath = join(spec, "spec", "spec-manifest.json");
  const specManifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  const victim = specManifest.readiness.operations_generatable[0];
  assert.ok(victim, "夹具里至少要有一个可生成的操作");
  specManifest.readiness.operations_generatable = specManifest.readiness.operations_generatable.filter(
    (id) => id !== victim,
  );
  specManifest.readiness.operations_must_be_refused = [...specManifest.readiness.operations_must_be_refused, victim];
  writeFileSync(manifestPath, JSON.stringify(specManifest, null, 2));
  // 包清单里登记了 spec-manifest 的哈希，改了内容就要同步，否则读取器会先报引用不一致。
  const packageManifestPath = join(spec, "manifest.json");
  const packageManifest = JSON.parse(readFileSync(packageManifestPath, "utf8"));
  const entry = packageManifest.files.find((file) => file.path === "spec/spec-manifest.json");
  const bytes = readFileSync(manifestPath);
  entry.bytes = bytes.length;
  entry.sha256 = createHash("sha256").update(bytes).digest("hex");
  writeFileSync(packageManifestPath, JSON.stringify(packageManifest, null, 2));

  const architecture = loadArchitecture(join(PROJECT_ROOT, "examples", "fixture-architecture.json"));
  const { writer, input, implementationMap } = generate({ specRoot: spec, architecture, outDir: join(dir, "code") });

  const mustRefuse = [...input.mustRefuse];
  assert.ok(mustRefuse.includes(victim));
  for (const operationId of mustRefuse) {
    assert.ok(
      implementationMap.refused.some((refusal) => refusal.operation_id === operationId),
      `${operationId} 必须出现在 refused 里`,
    );
    assert.ok(
      !implementationMap.implemented.some((implemented) => implemented.operation_id === operationId),
      `${operationId} 不得被实现`,
    );
  }
  assert.ok(implementationMap.implemented.length > 0, "其余操作仍应被生成");
  const route = readFileSync(writer.absolute(implementationMap.implemented[0].file), "utf8");
  assert.match(route, /runQuery\(/);
  // 生成的路由里不得出现任何硬编码的业务行数据。
  assert.ok(!/夹具文章/.test(route));
  // 被拒绝的操作也不能悄悄出现在守卫的"已支持形态"里。
  assert.ok(!route.includes(`"${victim}"]]`) || !new RegExp(`supportedShapes[^\\n]*${victim}`).test(route));

  const manifest = seal({
    writer,
    input,
    implementationMap,
    architecture,
    validation: { no_api_proxy: { passed: true, verdict: "passed", findings: [] }, build: null, runtime: null },
  });
  assert.equal(manifest.package_type, "code-package");
  for (const file of manifest.files) {
    assert.ok(existsSync(writer.absolute(file.path)), `manifest 列了不存在的文件：${file.path}`);
    assert.ok(!file.path.includes("node_modules"));
  }
  const delivery = readFileSync(writer.absolute("DELIVERY.md"), "utf8");
  assert.match(delivery, /被拒绝生成的操作/);
  assert.ok(!delivery.includes("待填写"));
  rmSync(dir, { recursive: true, force: true });
});

test("输入只读：生成不会写入 Spec 包", { skip: specFixtureAvailable ? false : "缺少夹具" }, () => {
  const dir = scratch();
  const spec = join(dir, "spec");
  cpSync(FIXTURE_SPEC, spec, { recursive: true });
  const before = execFileSync("bash", ["-c", `find "${spec}" -type f -exec shasum {} + | sort`], { encoding: "utf8" });
  execFileSync(
    "node",
    [
      join(PROJECT_ROOT, "src", "cli.mjs"),
      "generate",
      "--spec",
      spec,
      "--architecture",
      join(PROJECT_ROOT, "examples", "fixture-architecture.json"),
      "--out",
      join(dir, "code"),
    ],
    { encoding: "utf8" },
  );
  const after = execFileSync("bash", ["-c", `find "${spec}" -type f -exec shasum {} + | sort`], { encoding: "utf8" });
  assert.equal(before.replaceAll(spec, "<s>"), after.replaceAll(spec, "<s>"));
  rmSync(dir, { recursive: true, force: true });
});

test("Spec 包移到新路径后仍可生成（包内引用是包根相对的）", { skip: specFixtureAvailable ? false : "缺少夹具" }, () => {
  const dir = scratch();
  const moved = join(dir, "deep", "nested", "spec");
  cpSync(FIXTURE_SPEC, moved, { recursive: true });
  const out = execFileSync(
    "node",
    [
      join(PROJECT_ROOT, "src", "cli.mjs"),
      "generate",
      "--spec",
      moved,
      "--architecture",
      join(PROJECT_ROOT, "examples", "fixture-architecture.json"),
      "--out",
      join(dir, "code"),
    ],
    { encoding: "utf8" },
  );
  assert.equal(JSON.parse(out).ok, true);
  rmSync(dir, { recursive: true, force: true });
});

test("物理隔离：src/ 不 import 旧仓库或兄弟仓库", () => {
  const out = execFileSync(
    "bash",
    ["-c", `grep -rnE "^\\s*(import|export).*(ai-website-cloner-baseline|/baseline/(collector|spec-analyzer))" "${join(PROJECT_ROOT, "src")}" || true`],
    { encoding: "utf8" },
  ).trim();
  assert.equal(out, "");
});

test("CLI：adapters 只列实现了的适配器；未知命令非零退出", () => {
  const listed = JSON.parse(execFileSync("node", [join(PROJECT_ROOT, "src", "cli.mjs"), "adapters"], { encoding: "utf8" }));
  assert.equal(listed.implemented.length, 1);
  // 前端已实现：清单必须如实反映，且声明具体是哪个框架。
  assert.equal(listed.implemented[0].frontend_supported, true);
  assert.equal(listed.implemented[0].frontend.framework, "next");
  let failed = false;
  try {
    execFileSync("node", [join(PROJECT_ROOT, "src", "cli.mjs"), "bogus"], { encoding: "utf8", stdio: "pipe" });
  } catch (error) {
    failed = true;
    assert.match(String(error.stderr), /unknown command/);
  }
  assert.ok(failed);
});

// ---------------------------------------------------------------------------
// 独立审计 F-1 / F-2 / F-3 / F-6 的回归 + 本轮新增能力
// ---------------------------------------------------------------------------

const GET_LIST_OPERATION = {
  operation_id: "list-filtered",
  completeness: { binding_complete: true },
  statements: [{ order: 0, parameterized_sql: "SELECT id FROM t WHERE s = :query_status" }],
  parameter_bindings: [{ source: "query", source_path: "status", placeholder: "query_status" }],
  response_mappings: [{ statement_order: 0, source_column: "id", target_json_path: "data.list[].id", transform: "identity" }],
  response_envelope: { data_path: "data.list", constants: { code: 0 } },
  result_assembly: { root_statement_order: 0 },
  pagination: { total_source: null },
};
const GET_LIST_API = {
  operation_id: "list-filtered",
  method: "GET",
  path_template: "/api/list",
  request: { parameters: [{ source: "query", name: "status" }] },
};

test("F-1：守卫在任何 SQL 之前拦住被拒绝的与从未观察过的请求形态", () => {
  const { source } = emitRouteFile({
    method: "GET",
    operations: [GET_LIST_OPERATION],
    apiById: new Map([
      ["list-filtered", GET_LIST_API],
      ["list-unfiltered", { operation_id: "list-unfiltered", method: "GET", path_template: "/api/list", request: { parameters: [] } }],
    ]),
    refusedOperations: [{ operation_id: "list-unfiltered", reasons: ["缺 pagination_page_base"] }],
  });
  assert.ok(source, "应生成路由");
  // 守卫必须出现在第一条 runQuery 之前。
  const guardIndex = source.indexOf("unsupported request shape");
  const queryIndex = source.indexOf("await runQuery");
  assert.ok(guardIndex > 0 && guardIndex < queryIndex, "守卫必须在任何 runQuery 之前返回");
  assert.match(source, /supportedShapes = new Map<string, string>\(\[\["status","list-filtered"\]\]\)/);
  // 被拒绝形态（空查询串）带上确切理由。
  assert.match(source, /refusedShapes = new Map<string, string>\(\[\["","list-unfiltered: 缺 pagination_page_base"\]\]\)/);
  assert.match(source, /\{ status: 501 \}/);
});

test("F-2：验证汇总把任一失败传播成 failed；全未执行是 not_run 而不是通过", () => {
  const allPassed = summarizeValidation({
    no_api_proxy: { verdict: "passed" },
    build: { install: { verdict: "passed" }, typecheck: { verdict: "passed" }, build: { verdict: "passed" } },
    runtime: {
      server: { verdict: "passed" },
      requests: [{ case_id: "a", verdict: "passed" }],
      refused_shape_checks: [{ label: "r", verdict: "passed" }],
      frontend_render: { verdict: "passed" },
      liveness: { verdict: "passed" },
    },
  });
  assert.equal(allPassed.verdict, "passed");

  for (const injected of [
    { build: { install: { verdict: "passed" }, typecheck: { verdict: "passed" }, build: { verdict: "failed" } } },
    { runtime: { server: { verdict: "passed" }, requests: [{ case_id: "a", verdict: "failed" }], liveness: { verdict: "passed" } } },
    { runtime: { server: { verdict: "passed" }, requests: [], liveness: { verdict: "failed" } } },
    { runtime: { server: { verdict: "passed" }, requests: [], refused_shape_checks: [{ label: "r", verdict: "failed" }], liveness: { verdict: "passed" } } },
    { runtime: { server: { verdict: "passed" }, requests: [], frontend_render: { verdict: "failed" }, liveness: { verdict: "passed" } } },
  ]) {
    const summary = summarizeValidation({ no_api_proxy: { verdict: "passed" }, build: null, runtime: null, ...injected });
    assert.equal(summary.verdict, "failed", `注入失败后应判 failed：${JSON.stringify(injected)}`);
    assert.ok(summary.failed_checks.length > 0);
  }

  const nothingRun = summarizeValidation({ no_api_proxy: undefined, build: null, runtime: null });
  assert.equal(nothingRun.verdict, "not_run");
  assert.match(nothingRun.note, /未验证 ≠ 通过/);
});

test("F-2：验证失败必须让封包变成 blocked，不能标 complete", { skip: specFixtureAvailable ? false : "缺少夹具" }, () => {
  const dir = scratch();
  const architecture = loadArchitecture(join(PROJECT_ROOT, "examples", "fixture-architecture.json"));
  const { writer, input, implementationMap } = generate({ specRoot: FIXTURE_SPEC, architecture, outDir: join(dir, "code") });
  const failing = {
    no_api_proxy: { verdict: "passed", passed: true, findings: [] },
    build: { install: { verdict: "passed" }, typecheck: { verdict: "passed" }, build: { verdict: "failed", exit_code: 1 }, verdict: "failed" },
    runtime: null,
  };
  failing.summary = summarizeValidation(failing);
  assert.equal(failing.summary.verdict, "failed");
  writer.addGap({
    id: "G5-validation-failed",
    what: "注入的构建失败",
    why: "test",
    impact: "不可交付",
    owner_stage: "code-generator",
    blocking: true,
  });
  const manifest = seal({ writer, input, implementationMap, architecture, validation: failing });
  assert.equal(manifest.status, "blocked", "验证失败的包不得标 complete");
  rmSync(dir, { recursive: true, force: true });
});

test("F-6：封包前按磁盘实物重新核验登记信息", { skip: specFixtureAvailable ? false : "缺少夹具" }, () => {
  const dir = scratch();
  const architecture = loadArchitecture(join(PROJECT_ROOT, "examples", "fixture-architecture.json"));
  const { writer } = generate({ specRoot: FIXTURE_SPEC, architecture, outDir: join(dir, "code") });
  const target = "project/next-env.d.ts";
  const before = writer.files.find((file) => file.path === target);
  assert.ok(before, "应登记了 next-env.d.ts");
  // 模拟构建改写交付目录里的文件。
  writeFileSync(writer.absolute(target), `${readFileSync(writer.absolute(target), "utf8")}\n/// <reference types="next/types/routes" />\n`);
  const integrity = writer.refreshRegisteredFiles();
  assert.equal(integrity.refreshed.length, 1);
  assert.equal(integrity.refreshed[0].path, target);
  assert.notEqual(integrity.refreshed[0].was.sha256, integrity.refreshed[0].now.sha256);
  const after = writer.files.find((file) => file.path === target);
  assert.equal(after.sha256, integrity.refreshed[0].now.sha256);
  assert.equal(after.bytes, statSync(writer.absolute(target)).size);
  rmSync(dir, { recursive: true, force: true });
});

test("G3：前端页面按证据生成 —— 绑定字段渲染数据，未证明的列显式留空", () => {
  const componentsSpec = {
    components: [
      {
        component_id: "region-1",
        is_dom_container: true,
        tag: "table",
        rect: { x: 0, y: 0, width: 600, height: 200 },
        computed_style: { display: "table", color: "rgb(0, 0, 0)" },
        children: [],
        labels: [
          { text: "ID", rect: { x: 10, y: 10, width: 30, height: 20 }, style: {}, data_binding: { bound: false, reason: "no_matching_field_value" } },
          { text: "状态", rect: { x: 200, y: 10, width: 30, height: 20 }, style: {}, data_binding: { bound: false, reason: "no_matching_field_value" } },
          { text: "1", rect: { x: 10, y: 40, width: 30, height: 20 }, style: {}, data_binding: { bound: true, row_index: 0, target_json_path: "data.list[].id" } },
          { text: "2", rect: { x: 10, y: 70, width: 30, height: 20 }, style: {}, data_binding: { bound: true, row_index: 1, target_json_path: "data.list[].id" } },
        ],
        controls: [],
        repeating_structure: {
          is_repeating: true,
          array_path: "data.list[]",
          operation_id: "list-filtered",
          fields: [{ target_json_path: "data.list[].id", field: "id" }],
        },
      },
    ],
  };
  const { source, deviations, data_endpoint: endpoint } = emitPageFile({
    componentsSpec,
    behaviorsSpec: { behaviors: [] },
    apiOperations: [{ operation_id: "list-filtered", exact_url: "http://t/api/list?status=0" }],
    implementedOperationIds: ["list-filtered"],
    routePath: "/list",
  });
  assert.ok(source);
  assert.equal(endpoint, "/api/list?status=0");
  assert.match(source, /data-field="id"/);
  // 「状态」列没有可证明字段 → 显式空单元格，而不是悄悄少一列。
  assert.match(source, /data-field-unprovable="状态"/);
  assert.ok(deviations.some((entry) => entry.kind === "column_without_provable_field"));
  // 表格容器必须渲染 tr/td，不能在 <table> 里塞 div。
  assert.match(source, /<tbody>/);
  assert.match(source, /<tr key=\{rowIndex\}/);
  assert.ok(!/<div key=\{rowIndex\}/.test(source));
});

test("G3：取数操作没被生成时拒绝出页面，不做静态假页", () => {
  const componentsSpec = {
    components: [
      {
        component_id: "region-1",
        is_dom_container: true,
        tag: "div",
        rect: { x: 0, y: 0, width: 10, height: 10 },
        computed_style: {},
        children: [],
        labels: [],
        controls: [],
        repeating_structure: { is_repeating: true, array_path: "data.list[]", operation_id: "refused-op", fields: [] },
      },
    ],
  };
  const result = emitPageFile({
    componentsSpec,
    behaviorsSpec: { behaviors: [] },
    apiOperations: [{ operation_id: "refused-op", exact_url: "http://t/api/x" }],
    implementedOperationIds: [],
    routePath: "/x",
  });
  assert.equal(result.source, null);
  assert.match(result.refusal, /没有真实数据来源就不生成页面/);
});

test("G3：未观察到交互的控件不挂 handler，并进偏差清单", () => {
  const componentsSpec = {
    components: [
      {
        component_id: "region-1",
        is_dom_container: true,
        tag: "div",
        rect: { x: 0, y: 0, width: 100, height: 100 },
        computed_style: {},
        children: [],
        labels: [{ text: "x", rect: { x: 0, y: 0, width: 1, height: 1 }, style: {}, data_binding: { bound: true, row_index: 0, target_json_path: "data.list[].id" } },
                 { text: "y", rect: { x: 0, y: 10, width: 1, height: 1 }, style: {}, data_binding: { bound: true, row_index: 1, target_json_path: "data.list[].id" } }],
        controls: [
          { control_index: 0, tag: "button", visible_text: "查询", style: {}, rect: { x: 0, y: 0, width: 10, height: 10 } },
          { control_index: 1, tag: "button", visible_text: "导出", style: {}, rect: { x: 20, y: 0, width: 10, height: 10 } },
        ],
        repeating_structure: { is_repeating: true, array_path: "data.list[]", operation_id: "op", fields: [{ target_json_path: "data.list[].id", field: "id" }] },
      },
    ],
  };
  const { source, deviations } = emitPageFile({
    componentsSpec,
    behaviorsSpec: {
      behaviors: [
        { behavior_id: "b0", matched_component_id: "region-1", matched_control_index: 0, status: "ok", triggered_operations: ["op"] },
      ],
    },
    apiOperations: [{ operation_id: "op", exact_url: "http://t/api/x" }],
    implementedOperationIds: ["op"],
    routePath: "/x",
  });
  assert.match(source, /data-control-index="0"[^>]*onClick/);
  assert.match(source, /data-control-index="1"[^>]*data-behavior="unobserved"/);
  assert.ok(deviations.some((entry) => entry.kind === "control_behavior_unobserved" && entry.control_index === 1));
});

test("S5 联动：响应是未证明契约的二进制时，生成器必须拒绝该操作", () => {
  const reasons = refusalReasons(GET_LIST_OPERATION, {
    ...GET_LIST_API,
    response: { binary: { container: "ooxml-xlsx", cell_contract: { evidence_level: "NOT_PROVEN", reason: "未实现" } } },
  });
  assert.ok(reasons.some((reason) => /二进制/.test(reason)));
});
