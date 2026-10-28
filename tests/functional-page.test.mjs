/**
 * 功能性页面（frontend.mode = functional）：由已生成的后端操作派生，控件与请求形状都来自 Spec。
 */

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { loadArchitecture } from "../src/architecture.mjs";
import { emitFunctionalPage } from "../src/adapters/nextjs-mysql/emit-functional-page.mjs";

const TENANT = { source: "header", source_path: "tenant-id", placeholder: "header_tenant_id", value: "1", statement_order: 0 };
const SESSION = { source: "session", source_path: "data.user.id", placeholder: "session_user_id", value: null, statement_order: 1 };
const q = (name, extra = {}) => ({ source: "query", name, type: "number", examples: [1], ...extra });
const PAGING = [q("pageNo", { behavior: "pagination_page", examples: [1, 2] }), q("pageSize", { behavior: "pagination_size", examples: [20] })];

function listDb(id) {
  return {
    operation_id: id,
    parameter_bindings: [TENANT],
    pagination: { total_source: { statement_order: 0 } },
    response_envelope: { data_path: "data.list" },
    response_mappings: [
      { source_column: "COUNT(*)", target_json_path: "data.total", transform: "identity" },
      { source_column: "id", target_json_path: "data.list[].id", transform: "identity" },
      { source_column: "name", target_json_path: "data.list[].name", transform: "identity" },
      { source_column: "birthday", target_json_path: "data.list[].birthday", transform: "mysql_datetime_to_epoch_ms" },
    ],
    statements: [],
  };
}

function fixture({ withCreate = true, withUpdate = true, withGet = true, withDelete = true, withBatch = false, withCombo = false } = {}) {
  const apis = [
    { operation_id: "list", method: "GET", path_template: "/api/page", request: { parameters: PAGING } },
    { operation_id: "list-name", method: "GET", path_template: "/api/page", request: { parameters: [...PAGING, q("name", { type: "string", examples: ["abc"] })] } },
    { operation_id: "list-sex", method: "GET", path_template: "/api/page", request: { parameters: [...PAGING, q("sex", { examples: [1, 2] })] } },
    { operation_id: "list-range", method: "GET", path_template: "/api/page", request: { parameters: [...PAGING, q("createTime", { type: "array", examples: ["2026-10-19 00:00:00"] })] } },
  ];
  if (withCombo) apis.push({ operation_id: "list-combo", method: "GET", path_template: "/api/page", request: { parameters: [...PAGING, q("name", { type: "string", examples: ["abc"] }), q("sex", { examples: [1, 2] })] } });
  const dbs = [listDb("list"), listDb("list-name"), listDb("list-sex"), listDb("list-range"), ...(withCombo ? [listDb("list-combo")] : [])];
  dbs.find((entry) => entry.operation_id === "list-range").parameter_bindings = [
    { source: "query", source_path: "createTime", placeholder: "query_createTime", statement_order: 0 },
    { source: "query", source_path: "createTime", placeholder: "query_createTime", statement_order: 0 },
    TENANT,
  ];
  if (withGet) {
    apis.push({ operation_id: "get", method: "GET", path_template: "/api/get", request: { parameters: [q("rowid", { examples: [3474] })] } });
    dbs.push({
      operation_id: "get",
      parameter_bindings: [{ source: "query", source_path: "rowid", placeholder: "query_rowid", statement_order: 0 }, TENANT],
      statements: [{ order: 0, parameterized_sql: "SELECT id, name, birthday FROM t WHERE id = :query_rowid AND tenant_id = :header_tenant_id" }],
      response_envelope: { data_path: null, payload_kind: "object" },
      response_mappings: [
        { source_column: "id", target_json_path: "data.id", transform: "identity" },
        { source_column: "name", target_json_path: "data.name", transform: "identity" },
        { source_column: "birthday", target_json_path: "data.birthday", transform: "mysql_datetime_to_epoch_ms" },
      ],
    });
  }
  const body = (name, type, examples) => ({ source: "body", name, type, examples });
  if (withCreate) {
    apis.push({ operation_id: "create", method: "POST", path_template: "/api/create", request: { parameters: [body("name", "string", ["n"]), body("birthday", "string", ["1696152531610"]), body("description", "string", ["<p>x</p>"])] } });
    dbs.push({
      operation_id: "create",
      parameter_bindings: [
        { source: "body", source_path: "name", placeholder: "body_name", statement_order: 0 },
        { source: "body", source_path: "birthday", placeholder: "body_birthday", transform: "epoch_ms_to_mysql_datetime", transform_args: { utc_offset_minutes: 480 }, statement_order: 0 },
        { source: "body", source_path: "description", placeholder: "body_description", statement_order: 0 },
        TENANT,
        SESSION,
      ],
      statements: [{ order: 0, parameterized_sql: "INSERT INTO t (name, birthday, description) VALUES (:body_name, :body_birthday, :body_description)" }],
      response_derived_mappings: [{ source: "insert_generated_key", evidence_level: "OBSERVED", primary_key: "id", table: "t" }],
    });
  }
  if (withUpdate) {
    apis.push({ operation_id: "update", method: "PUT", path_template: "/api/update", request: { parameters: [body("id", "number", [1]), body("name", "string", ["n"]), body("birthday", "number", [1696152532000]), body("description", "string", ["<p>x</p>"])] } });
    dbs.push({
      operation_id: "update",
      parameter_bindings: [
        { source: "body", source_path: "id", placeholder: "body_id", statement_order: 1 },
        { source: "body", source_path: "name", placeholder: "body_name", statement_order: 1 },
        { source: "body", source_path: "birthday", placeholder: "body_birthday", transform: "epoch_ms_to_mysql_datetime", transform_args: { utc_offset_minutes: 480 }, statement_order: 1 },
        { source: "body", source_path: "description", placeholder: "body_description", statement_order: 1 },
        TENANT,
        SESSION,
      ],
      statements: [{ order: 1, parameterized_sql: "UPDATE t SET name = :body_name, birthday = :body_birthday, description = :body_description WHERE id = :body_id" }],
    });
  }
  if (withDelete) {
    apis.push({ operation_id: "delete", method: "DELETE", path_template: "/api/delete", request: { parameters: [q("id", { examples: [3474] })] } });
    dbs.push({
      operation_id: "delete",
      parameter_bindings: [{ source: "query", source_path: "id", placeholder: "query_id", statement_order: 1 }, TENANT, SESSION],
      statements: [{ order: 1, parameterized_sql: "UPDATE t SET deleted = 1 WHERE id = :query_id" }],
    });
  }
  if (withBatch) {
    apis.push({ operation_id: "batch", method: "DELETE", path_template: "/api/delete-list", request: { parameters: [q("ids", { type: "string", examples: ["1,2"] })] } });
    dbs.push({
      operation_id: "batch",
      parameter_bindings: [{ source: "query", source_path: "ids", placeholder: "query_ids_list", kind: "list", separator: ",", transform: "comma_list_to_in_list", statement_order: 1 }, TENANT, SESSION],
      statements: [{ order: 1, parameterized_sql: "UPDATE t SET deleted = 1 WHERE id IN (:query_ids)" }],
    });
  }
  return { apiOperations: apis, databaseOperations: dbs, implementedOperationIds: apis.map((api) => api.operation_id) };
}

function emit(options = {}, extra = {}) {
  return emitFunctionalPage({
    ...fixture(options),
    routePath: "/p",
    requestHeaderOverrides: { "x-session-user-id": "9001" },
    sessionHeader: "x-session-user-id",
    ...extra,
  });
}
const actions = (source) => new Set([...source.matchAll(/data-action="([a-z-]+)"/g)].map((match) => match[1]));
const gapIds = (result) => new Set(result.deviations.map((entry) => entry.gap_id));
const config = (result) => result.config;

test("列表、查询、重置、分页、新增、修改、删除都由已生成的操作派生；批量删除未生成 → 不渲染并有缺口", () => {
  const result = emit();
  assert.equal(result.refusal, null);
  assert.deepEqual([...actions(result.source)].sort(), ["create", "delete", "edit", "form-cancel", "page-next", "page-prev", "reset", "search"].sort());
  assert.match(result.source, /"create-submit"/);
  assert.match(result.source, /"edit-submit"/);
  const c = config(result);
  assert.deepEqual(c.columns.map((column) => [column.field, column.kind]), [["id", "text"], ["name", "text"], ["birthday", "datetime"]]);
  assert.equal(c.pkField, "id", "主键字段由 get 的 query 参数 → 绑定列 → 列表字段推导（参数名叫 rowid，不是 id）");
  assert.equal(c.get.param, "rowid");
  assert.deepEqual(c.update.fields.map((field) => field.name), ["name", "birthday", "description"], "id 字段从表单里拿出来");
  assert.equal(c.update.idField, "id");
  assert.equal(c.create.fields.find((field) => field.name === "birthday").kind, "datetime");
  assert.equal(c.create.fields.find((field) => field.name === "description").kind, "textarea", "示例值是 HTML → 文本域");
  assert.equal(c.remove.param, "id");
  assert.equal(c.batch, null);
  assert.ok(gapIds(result).has("G3-functional-batch-delete-missing"));
  assert.ok(!/batch-delete/.test(result.source), "没有批量删除操作就没有批量删除控件");
  assert.ok(gapIds(result).has("G3-functional-session-config"));
  assert.ok(gapIds(result).has("G3-functional-header-default-tenant-id"));
  assert.ok(gapIds(result).has("G3-functional-failure-feedback"));
  // 请求头：Spec 观察到的 tenant-id；会话头只在写请求上（配置值）
  assert.deepEqual(c.headers, { "tenant-id": "1" });
  assert.match(result.source, /const SESSION_HEADERS: Record<string, string> = \{"x-session-user-id":"9001"\};/);
  assert.match(result.source, /\.\.\.HEADERS, \.\.\.SESSION_HEADERS/);
  assert.ok(!result.source.includes("fetch(`${CONFIG.list.path}?${params.toString()}`, { headers: { accept: \"application/json\", ...HEADERS, ...SESSION_HEADERS"), "读请求不带会话头");
});

test("查询形状：只允许已生成的单参数形状；多值参数按 Spec 绑定数渲染多个输入；下拉选项取观察到的取值", () => {
  const c = config(emit());
  assert.deepEqual(c.shapes, [[], ["name"], ["sex"], ["createTime"]]);
  assert.deepEqual(c.filters.map((filter) => [filter.name, filter.kind, filter.count]), [["name", "text", 1], ["sex", "select", 1], ["createTime", "multi", 2]]);
  assert.deepEqual(c.filters.find((filter) => filter.name === "sex").options, ["1", "2"]);
  // 提交前核对 key 必须出现在 CONFIG.shapes 里（组合查询没有形状 → 不发请求）
  const { source } = emit();
  assert.match(source, /CONFIG\.shapes\.some\(\(shape\) => shape\.join\(","\) === key\)/);
  assert.match(source, /未发送请求/);
});

test("某个形状对应的操作没有生成 → 该查询项不渲染（不发会被拒绝的形状）", () => {
  const f = fixture();
  const kept = f.apiOperations.filter((api) => api.operation_id !== "list-sex");
  const result = emitFunctionalPage({ ...f, apiOperations: kept, implementedOperationIds: kept.map((api) => api.operation_id), routePath: "/p", requestHeaderOverrides: {}, sessionHeader: null });
  assert.ok(!config(result).filters.some((filter) => filter.name === "sex"));
  assert.deepEqual(config(result).shapes, [[], ["name"], ["createTime"]]);
});

test("操作没有生成时对应控件不渲染并有缺口：create / get(→修改) / update / delete", () => {
  const noCreate = emit({ withCreate: false });
  assert.ok(!actions(noCreate.source).has("create"));
  assert.ok(gapIds(noCreate).has("G3-functional-create-missing"));
  const noGet = emit({ withGet: false });
  assert.ok(!actions(noGet.source).has("edit"), "没有 get 就不能预填，修改不渲染");
  assert.ok(gapIds(noGet).has("G3-functional-update-missing"));
  assert.ok(gapIds(noGet).has("G3-functional-get-missing"));
  const noUpdate = emit({ withUpdate: false });
  assert.ok(!actions(noUpdate.source).has("edit"));
  const noDelete = emit({ withDelete: false });
  assert.ok(!actions(noDelete.source).has("delete"));
  assert.ok(gapIds(noDelete).has("G3-functional-delete-missing"));
});

test("架构没有给出会话头的值 → 需要会话的写控件不渲染并有缺口；只读功能仍在", () => {
  const result = emit({}, { requestHeaderOverrides: {} });
  const set = actions(result.source);
  for (const name of ["create", "edit", "delete"]) assert.ok(!set.has(name), `${name} 不应渲染`);
  for (const name of ["search", "reset", "page-prev", "page-next"]) assert.ok(set.has(name), `${name} 应渲染`);
  assert.ok(gapIds(result).has("G3-functional-write-controls-no-session"));
  assert.ok(!gapIds(result).has("G3-functional-session-config"));
  assert.match(result.source, /const SESSION_HEADERS: Record<string, string> = \{\};/);
  // 架构没有声明会话来源 → 同样不渲染写控件
  const undeclared = emit({}, { sessionHeader: null, requestHeaderOverrides: {} });
  assert.ok(!actions(undeclared.source).has("create"));
});

test("批量删除：有已生成的批量删除操作（ids 逗号串）才渲染复选框和按钮", () => {
  const result = emit({ withBatch: true });
  assert.ok(actions(result.source).has("batch-delete"));
  assert.deepEqual(config(result).batch, { path: "/api/delete-list", param: "ids", separator: "," });
  assert.ok(!gapIds(result).has("G3-functional-batch-delete-missing"));
  assert.match(result.source, /data-testid="row-select"/);
  assert.match(result.source, /data-action="select-row"/);
  assert.match(result.source, /disabled=\{selected\.length === 0\}/);
  // 单条 delete 不会被误认成批量删除
  assert.equal(config(result).remove.path, "/api/delete");
});

test("没有无过滤列表操作 / 驱动列表绑定会话来源 → 整页拒绝", () => {
  const f = fixture();
  const onlyFiltered = f.apiOperations.filter((api) => api.operation_id !== "list");
  const refused = emitFunctionalPage({ ...f, apiOperations: onlyFiltered, implementedOperationIds: onlyFiltered.map((api) => api.operation_id), routePath: "/p", requestHeaderOverrides: {}, sessionHeader: null });
  assert.equal(refused.source, null);
  assert.match(refused.refusal, /无过滤分页列表/);
  const sessionList = fixture();
  sessionList.databaseOperations[0].parameter_bindings.push({ ...SESSION });
  const refusedSession = emitFunctionalPage({ ...sessionList, routePath: "/p", requestHeaderOverrides: {}, sessionHeader: "x" });
  assert.equal(refusedSession.source, null);
  assert.match(refusedSession.refusal, /会话/);
  // header 绑定没有观察值也没有覆盖 → 拒绝
  const noValue = fixture();
  noValue.databaseOperations[0].parameter_bindings = [{ ...TENANT, value: null }];
  const refusedHeader = emitFunctionalPage({ ...noValue, routePath: "/p", requestHeaderOverrides: {}, sessionHeader: null });
  assert.equal(refusedHeader.source, null);
  assert.match(refusedHeader.refusal, /没有观察值/);
});

test("列头文案：按列表行已绑定单元格的横坐标对应表头；没有证据的字段用字段名；操作列夹在中间不影响；不渲染采集到的样本行", () => {
  const label = (text, x, y = 100) => ({ text, rect: { x, y, width: 50, height: 20 }, data_binding: { bound: false, reason: "no_matching_field_value" } });
  const cell = (path, x, y = 300) => ({ text: "v", rect: { x, y, width: 50, height: 20 }, data_binding: { bound: true, target_json_path: path } });
  const spec = (header, cells) => ({ components: [{ component_id: "h", is_dom_container: true, repeating_structure: { is_repeating: false }, labels: header }, { component_id: "b", is_dom_container: true, repeating_structure: { is_repeating: false }, labels: cells }] });
  // 页面列序（编号、名字、出生年）与字段序一致，且操作列夹在中间
  const ok = emit({}, { componentsSpec: spec([label("编号", 12), label("名字", 112), label("操作", 160), label("出生年", 212)], [cell("data.list[].id", 10), cell("data.list[].name", 100), cell("data.list[].birthday", 200)]) });
  assert.deepEqual(config(ok).columns.map((column) => column.label), ["编号", "名字", "出生年"]);
  assert.ok(gapIds(ok).has("G3-functional-header-text-by-position"));
  // 页面列序与字段序不同：按单元格位置对应，而不是按序号
  const reordered = emit({}, { componentsSpec: spec([label("出生年", 12), label("名字", 112), label("编号", 212)], [cell("data.list[].birthday", 10), cell("data.list[].name", 100), cell("data.list[].id", 200)]) });
  assert.deepEqual(config(reordered).columns.map((column) => column.label), ["编号", "名字", "出生年"]);
  // 部分字段没有已绑定单元格 → 该字段用字段名
  const partial = emit({}, { componentsSpec: spec([label("编号", 12), label("名字", 112)], [cell("data.list[].id", 10), cell("data.list[].name", 100)]) });
  assert.deepEqual(config(partial).columns.map((column) => column.label), ["编号", "名字", "birthday"]);
  // 距离太远 / 两个字段挤到同一个表头 → 都用字段名
  const far = emit({}, { componentsSpec: spec([label("甲", 900)], [cell("data.list[].id", 10), cell("data.list[].name", 100)]) });
  assert.deepEqual(config(far).columns.map((column) => column.label), ["id", "name", "birthday"]);
  const clash = emit({}, { componentsSpec: spec([label("甲", 50)], [cell("data.list[].id", 10), cell("data.list[].name", 100)]) });
  assert.deepEqual(config(clash).columns.map((column) => column.label), ["id", "name", "birthday"]);
  // 没有任何已绑定单元格（旧行为会按序号硬配）→ 全部字段名
  const noCells = emit({}, { componentsSpec: spec([label("甲", 10), label("乙", 100), label("丙", 200)], []) });
  assert.deepEqual(config(noCells).columns.map((column) => column.label), ["id", "name", "birthday"]);
  assert.ok(gapIds(noCells).has("G3-functional-header-text-by-field-name"));
  // 一页两张列表：另一张列表（别的操作）的同名字段单元格不参与
  const otherCell = (path, x) => ({ text: "v", rect: { x, y: 300, width: 50, height: 20 }, data_binding: { bound: true, target_json_path: path, operation_id: "some-other-list" } });
  const twoLists = emit({}, { componentsSpec: spec([label("编号", 12), label("名字", 112), label("出生年", 212), label("别表编号", 700)], [cell("data.list[].id", 10), cell("data.list[].name", 100), cell("data.list[].birthday", 200), otherCell("data.list[].id", 702), otherCell("data.list[].id", 703), otherCell("data.list[].id", 704)]) });
  assert.deepEqual(config(twoLists).columns.map((column) => column.label), ["编号", "名字", "出生年"]);
  const sampleSpec = { components: [{ component_id: "row", is_dom_container: true, repeating_structure: { is_repeating: false }, labels: [{ text: "CAPTURED-SAMPLE", rect: { x: 1, y: 300, width: 5, height: 5 }, data_binding: { bound: false, reason: "value_equality_only_no_corroboration" } }] }] };
  assert.ok(!emit({}, { componentsSpec: sampleSpec }).source.includes("CAPTURED-SAMPLE"));
});

test("架构 frontend.mode：默认 visual，functional 可选，其它值拒绝", () => {
  const dir = mkdtempSync(join(tmpdir(), "arch-mode-"));
  try {
    const write = (frontend) => {
      const path = join(dir, "a.json");
      writeFileSync(path, JSON.stringify({
        $schema: "baseline/code-generator/architecture/v1",
        decided_by: "t",
        backend: { language: "typescript", framework: "next", api_style: "route-handlers" },
        database: { engine: "mysql", driver: "mysql2" },
        frontend,
      }));
      return path;
    };
    assert.equal(loadArchitecture(write({ framework: "next" })).frontend.mode, "visual");
    assert.equal(loadArchitecture(write({ framework: "next", mode: "functional" })).frontend.mode, "functional");
    assert.throws(() => loadArchitecture(write({ framework: "next", mode: "fancy" })), /frontend\.mode/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const RUN112 = "/Users/waitforpro/source/baseline/output/collector-runs/_downstream-trial10/demo01-112-fw";
test("集成：Run-112 Spec + functional 模式生成页面；默认 visual 模式输出不受影响", { skip: existsSync(RUN112) ? false : "缺少 Run-112 Spec 包" }, async () => {
  const { generate } = await import("../src/generate-run.mjs");
  const { readFileSync } = await import("node:fs");
  const dir = mkdtempSync(join(tmpdir(), "fn-int-"));
  try {
    const arch = (frontend) => {
      const path = join(dir, `arch-${frontend.mode ?? "visual"}.json`);
      writeFileSync(path, JSON.stringify({
        $schema: "baseline/code-generator/architecture/v1",
        decided_by: "test",
        backend: { language: "typescript", framework: "next", api_style: "route-handlers" },
        database: { engine: "mysql", driver: "mysql2" },
        session: { user_id: { source: "request_header", header: "x-session-user-id" } },
        frontend,
      }));
      return loadArchitecture(path);
    };
    const fn = generate({ specRoot: RUN112, architecture: arch({ framework: "next", route_path: "/contact", mode: "functional", request_headers: { "x-session-user-id": "9001" } }), outDir: join(dir, "fn") });
    assert.equal(fn.implementationMap.frontend.generated, true, fn.implementationMap.frontend.reason);
    assert.equal(fn.implementationMap.frontend.mode, "functional");
    for (const control of ["search", "reset", "create", "edit", "delete", "page-next"]) assert.ok(fn.implementationMap.frontend.controls.includes(control), control);
    assert.ok(fn.writer.gaps.some((gap) => gap.id === "G3-functional-batch-delete-missing" && gap.blocking === false));
    const page = readFileSync(fn.writer.absolute("project/src/app/contact/page.tsx"), "utf8");
    assert.match(page, /data-mode="functional"/);
    assert.ok(!/分页准备数据|REDACTED/.test(page));
    const visual = generate({ specRoot: RUN112, architecture: arch({ framework: "next", route_path: "/contact" }), outDir: join(dir, "visual") });
    const visualPage = readFileSync(visual.writer.absolute("project/src/app/contact/page.tsx"), "utf8");
    assert.ok(!/data-mode="functional"/.test(visualPage), "默认模式仍走视觉驱动生成");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("多参数过滤形状：不为它渲染查询项，形状仍进 shapes；记准确的组合说明缺口，不再记“不渲染”缺口，也不记 single-shape", () => {
  const result = emit({ withCombo: true });
  assert.deepEqual(config(result).filters.map((filter) => filter.name), ["name", "sex", "createTime"]);
  assert.ok(config(result).shapes.some((shape) => shape.join(",") === "name,sex"));
  const ids = gapIds(result);
  assert.ok(ids.has("G3-functional-filter-combinations"));
  assert.ok(![...ids].some((id) => id.startsWith("G3-functional-filter-skipped-")), "不再产出“不渲染”缺口");
  assert.ok(!ids.has("G3-functional-filter-single-shape"));
  const gap = result.deviations.find((entry) => entry.gap_id === "G3-functional-filter-combinations");
  assert.match(gap.note, /\(name,sex\)/);
  assert.match(gap.note, /三项同时填写/);
  assert.match(gap.impact, /NOT_PROVEN/);
  assert.ok(!/页面不为它渲染/.test(gap.note));
});

test("没有多参数形状：仍是 single-shape 缺口，没有组合缺口", () => {
  const result = emit({});
  const ids = gapIds(result);
  assert.ok(ids.has("G3-functional-filter-single-shape"));
  assert.ok(!ids.has("G3-functional-filter-combinations"));
});

test("search 逻辑：已填查询项集合与多参数形状完全一致→发请求；未命中（单项缺失/三项）→提示不发", () => {
  const result = emit({ withCombo: true });
  const body = result.source.match(/function search\(\) \{([\s\S]*?)\n  \}\n\n  function reset/)[1]
    .replace(/Record<string, string\[\]>/g, "Object").replace(/\\`/g, "`");
  const run = (draftValues, shapes) => {
    const calls = { applied: null, message: null };
    const CONFIG = { list: { firstPage: 1 }, filters: config(result).filters, shapes };
    const fn = new Function("CONFIG", "draft", "setMessage", "setApplied", "setPage", `${body.replace(/const filled: Object/, "const filled")}`);
    fn(CONFIG, draftValues, (m) => { calls.message = m; }, (a) => { calls.applied = a; }, () => {});
    return calls;
  };
  const shapes = config(result).shapes;
  const hit = run({ name: ["abc"], sex: ["1"] }, shapes);
  assert.deepEqual(hit.applied, { name: ["abc"], sex: ["1"] });
  assert.equal(hit.message, null);
  const miss = run({ name: ["abc"], sex: ["1"], createTime: ["a", "b"] }, shapes);
  assert.equal(miss.applied, null);
  assert.match(miss.message, /未发送请求/);
  const missCombo = run({ sex: ["1"], createTime: ["a", "b"] }, shapes);
  assert.equal(missCombo.applied, null);
});

test("批量删除的参数名取自该操作的列表绑定 source_path（不写死 ids）；没有列表绑定的 DELETE 不会被当成批量删除", () => {
  const f = fixture({ withBatch: true });
  const api = f.apiOperations.find((entry) => entry.operation_id === "batch");
  api.request.parameters = [q("idlist", { type: "string", examples: ["1,2"] })];
  f.databaseOperations.find((entry) => entry.operation_id === "batch").parameter_bindings[0].source_path = "idlist";
  const result = emitFunctionalPage({ ...f, routePath: "/p", requestHeaderOverrides: { "x-session-user-id": "9001" }, sessionHeader: "x-session-user-id" });
  assert.equal(config(result).batch.param, "idlist");
  // 去掉列表绑定：同一个 DELETE 只是普通删除，不渲染批量删除并有缺口
  const g = fixture({ withBatch: true, withDelete: false });
  g.databaseOperations.find((entry) => entry.operation_id === "batch").parameter_bindings[0] = { source: "query", source_path: "ids", placeholder: "query_ids", statement_order: 1 };
  const plain = emitFunctionalPage({ ...g, routePath: "/p", requestHeaderOverrides: { "x-session-user-id": "9001" }, sessionHeader: "x-session-user-id" });
  assert.equal(config(plain).batch, null);
  assert.ok(gapIds(plain).has("G3-functional-batch-delete-missing"));
});

test("一页里有别的资源的写操作（字典管理：列表是类型表，Spec 里先出现数据表的新增）：只取写本页列表那张表的写操作", () => {
  const f = fixture();
  const create = f.apiOperations.find((api) => api.operation_id === "create");
  const createDb = f.databaseOperations.find((entry) => entry.operation_id === "create");
  f.databaseOperations.find((entry) => entry.operation_id === "list").statements = [{ order: 0, parameterized_sql: "SELECT id, name FROM t WHERE tenant_id = :header_tenant_id LIMIT 20" }];
  const otherApi = { ...create, operation_id: "other-create", path_template: "/api/other/create" };
  const otherDb = JSON.parse(JSON.stringify(createDb));
  otherDb.operation_id = "other-create";
  otherDb.statements = otherDb.statements.map((statement) => ({ ...statement, parameterized_sql: statement.parameterized_sql.replace("INSERT INTO t ", "INSERT INTO t_other ") }));
  const result = emitFunctionalPage({
    ...f,
    apiOperations: [otherApi, ...f.apiOperations],
    databaseOperations: [otherDb, ...f.databaseOperations],
    implementedOperationIds: ["other-create", ...(f.implementedOperationIds ?? f.apiOperations.map((api) => api.operation_id))],
    routePath: "/p",
    requestHeaderOverrides: { "x-session-user-id": "9001" },
    sessionHeader: "x-session-user-id",
  });
  assert.equal(config(result).create.path, "/api/create");
});

test("列表表名取不到（旧 Spec 没有语句）时不过滤写操作（保持旧行为）", () => {
  const f = fixture();
  assert.equal(config(emit()).create.path, "/api/create");
  assert.ok(!(f.databaseOperations.find((entry) => entry.operation_id === "list").statements ?? []).length);
});
