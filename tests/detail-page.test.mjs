/**
 * 一页多张列表的主从关联：取值相等检测（detectDetailLink）与从表子页面（scope）。
 */
import assert from "node:assert/strict";
import test from "node:test";

import { detectDetailLink, emitFunctionalPage } from "../src/adapters/nextjs-mysql/emit-functional-page.mjs";

const q = (name, extra = {}) => ({ source: "query", name, type: "number", examples: [1], ...extra });
const PAGING = [q("pageNo", { behavior: "pagination_page", examples: [1] }), q("pageSize", { behavior: "pagination_size", examples: [20] })];
const listDb = (id, table, extraBindings = []) => ({
  operation_id: id,
  parameter_bindings: extraBindings,
  pagination: { total_source: { statement_order: 0 } },
  response_envelope: { data_path: "data.list" },
  statements: [{ order: 0, parameterized_sql: `SELECT id, name FROM ${table} WHERE deleted = 0 LIMIT 20` }],
  response_mappings: [
    { source_column: "id", target_json_path: "data.list[].id", transform: "identity" },
    { source_column: "name", target_json_path: "data.list[].name", transform: "identity" },
    { source_column: "code", target_json_path: "data.list[].code", transform: "identity" },
  ],
  completeness: { binding_complete: true },
});
function fixture({ example = "T-1" } = {}) {
  const apis = [
    { operation_id: "type-page", method: "GET", path_template: "/api/type/page", request: { parameters: PAGING }, response: { sample_ref: "s/type.json" } },
    { operation_id: "data-page-by-type", method: "GET", path_template: "/api/data/page", request: { parameters: [...PAGING, q("typeCode", { type: "string", examples: [example] })] }, response: {} },
    { operation_id: "data-page-by-type-label", method: "GET", path_template: "/api/data/page", request: { parameters: [...PAGING, q("typeCode", { type: "string", examples: [example] }), q("label", { type: "string", examples: ["x"] })] }, response: {} },
  ];
  const dbs = [
    listDb("type-page", "t_type"),
    listDb("data-page-by-type", "t_data", [{ source: "query", source_path: "typeCode", placeholder: "query_typeCode", statement_order: 0 }]),
    listDb("data-page-by-type-label", "t_data", [{ source: "query", source_path: "typeCode", placeholder: "query_typeCode", statement_order: 0 }, { source: "query", source_path: "label", placeholder: "query_label", statement_order: 0, transform: "like_contains" }]),
  ];
  const samples = { "s/type.json": { code: 0, data: { total: 2, list: [{ id: 1, name: "类型一", code: "T-1" }, { id: 2, name: "类型二", code: "T-2" }] } } };
  return { apiOperations: apis, databaseOperations: dbs, implementedOperationIds: apis.map((api) => api.operation_id), readSample: (ref) => samples[ref] ?? null };
}

test("取值相等：从表只带一个等值参数的形状，参数取值出现在主列表样本某字段 → 关联（字段 code → 参数 typeCode）", () => {
  const f = fixture();
  assert.deepEqual(detectDetailLink({ ...f, mainOperationId: "type-page" }), { pathTemplate: "/api/data/page", linkParam: "typeCode", field: "code", operationId: "data-page-by-type" });
});

test("取值对不上任何主行字段 → 不关联；主列表没有样本 → 不关联", () => {
  assert.equal(detectDetailLink({ ...fixture({ example: "NOPE" }), mainOperationId: "type-page" }), null);
  assert.equal(detectDetailLink({ ...fixture(), readSample: () => null, mainOperationId: "type-page" }), null);
});

test("从表子页面：驱动形状是“分页 + 关联参数”；关联参数不出现在查询项里而是固定取地址上的值；主页面带行链接", () => {
  const f = fixture();
  const detail = emitFunctionalPage({ ...f, routePath: "/type/data", scope: { pathTemplate: "/api/data/page", linkParam: "typeCode" } });
  assert.ok(detail.source, detail.refusal);
  assert.equal(detail.driving_operation, "data-page-by-type");
  assert.deepEqual(detail.config.pinned, { name: "typeCode" });
  assert.deepEqual(detail.config.filters.map((filter) => filter.name), ["label"]);
  assert.match(detail.source, /function pinnedValue\(\)/);
  assert.match(detail.source, /data-testid="pinned"/);
  const main = emitFunctionalPage({ ...f, routePath: "/type", detailLink: { route: "/type/data", field: "code", param: "typeCode", label: "查看 data" } });
  assert.match(main.source, /data-testid="detail-link"/);
  // 不带 scope / detailLink 时页面里没有这些片段（与旧页面相同）
  const plain = emitFunctionalPage({ ...f, routePath: "/type" });
  assert.doesNotMatch(plain.source, /pinnedValue|detail-link|"pinned"|"detailLink"/);
});

test("观察到过空字符串的文本字段：表单允许留空并发送空串；其它字段仍不许为空", () => {
  const f = fixture();
  f.apiOperations.push({ operation_id: "data-create", method: "POST", path_template: "/api/data/create", request: { parameters: [{ source: "body", name: "name", type: "string", examples: ["n"] }, { source: "body", name: "colorType", type: "string", examples: [""] }] }, response: {} });
  f.databaseOperations.push({ operation_id: "data-create", parameter_bindings: [{ source: "body", source_path: "name", placeholder: "body_name", statement_order: 0 }, { source: "body", source_path: "colorType", placeholder: "body_colorType", statement_order: 0 }], statements: [{ order: 0, parameterized_sql: "INSERT INTO t_data (name, color_type) VALUES (:body_name, :body_colorType)" }], response_derived_mappings: [{ target_json_path: "data", source: "insert_generated_key", statement_order: 0, evidence_level: "OBSERVED" }], completeness: { binding_complete: true } });
  f.implementedOperationIds.push("data-create");
  const detail = emitFunctionalPage({ ...f, routePath: "/type/data", scope: { pathTemplate: "/api/data/page", linkParam: "typeCode" } });
  assert.ok(detail.config.create, JSON.stringify(detail.deviations.map((d) => d.gap_id)));
  assert.deepEqual(detail.config.create.fields.map((field) => [field.name, Boolean(field.allowEmpty)]), [["name", false], ["colorType", true]]);
  assert.match(detail.source, /raw\.trim\(\) === "" && !field\.allowEmpty/);
  const plain = emitFunctionalPage({ ...fixture(), routePath: "/type" });
  assert.doesNotMatch(plain.source, /allowEmpty/);
});
