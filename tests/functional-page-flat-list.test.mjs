/**
 * 功能性页面：无分页列表（响应 data 是裸数组，如树表 list）。
 * 驱动 = 无参数的数组列表读；不渲染翻页控件与总数；过滤形状沿用“一次一个条件、形状集合必须完全一致”。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { emitFunctionalPage } from "../src/adapters/nextjs-mysql/emit-functional-page.mjs";

const q = (name, extra = {}) => ({ source: "query", name, type: "number", behavior: "filter", examples: [1], ...extra });
const body = (name, type, examples) => ({ source: "body", name, type, examples });

function flatDb(id) {
  return {
    operation_id: id,
    parameter_bindings: [],
    pagination: { total_source: null },
    response_envelope: { data_path: "data", payload_kind: "array" },
    response_mappings: [
      { source_column: "id", target_json_path: "data[].id", transform: "identity" },
      { source_column: "name", target_json_path: "data[].name", transform: "identity" },
      { source_column: "parent_id", source_alias: "parentId", target_json_path: "data[].parentId", transform: "identity" },
      { source_column: "create_time", source_alias: "createTime", target_json_path: "data[].createTime", transform: "mysql_datetime_to_epoch_ms" },
    ],
    statements: [],
  };
}

function fixture({ withCombo = false, otherFlat = null } = {}) {
  const P = "/api/tree/list";
  const apis = [
    { operation_id: "list", method: "GET", path_template: P, request: { parameters: [] } },
    { operation_id: "list-parent", method: "GET", path_template: P, request: { parameters: [q("parentId")] } },
    { operation_id: "list-name", method: "GET", path_template: P, request: { parameters: [q("name", { type: "string", examples: ["abc"] })] } },
    { operation_id: "list-time", method: "GET", path_template: P, request: { parameters: [q("createTime", { type: "array", examples: ["2026-10-19 00:00:00"] })] } },
    { operation_id: "get", method: "GET", path_template: "/api/tree/get", request: { parameters: [q("id", { examples: [3] })] } },
    { operation_id: "create", method: "POST", path_template: "/api/tree/create", request: { parameters: [body("parentId", "number", [0]), body("name", "string", ["n"])] } },
    { operation_id: "update", method: "PUT", path_template: "/api/tree/update", request: { parameters: [body("id", "number", [1]), body("parentId", "number", [0]), body("name", "string", ["n"])] } },
    { operation_id: "delete", method: "DELETE", path_template: "/api/tree/delete", request: { parameters: [q("id", { examples: [3] })] } },
  ];
  const dbs = ["list", "list-parent", "list-name", "list-time"].map(flatDb);
  if (withCombo) {
    apis.push({ operation_id: "list-combo", method: "GET", path_template: P, request: { parameters: [q("parentId"), q("name", { type: "string", examples: ["abc"] })] } });
    dbs.push(flatDb("list-combo"));
  }
  if (otherFlat) {
    apis.push({ operation_id: "other", method: "GET", path_template: otherFlat, request: { parameters: [] } });
    dbs.push(flatDb("other"));
  }
  dbs.push(
    {
      operation_id: "get",
      parameter_bindings: [{ source: "query", source_path: "id", placeholder: "query_id", statement_order: 0 }],
      statements: [{ order: 0, parameterized_sql: "SELECT id, name, parent_id AS parentId FROM t WHERE id = :query_id" }],
      response_envelope: { data_path: null, payload_kind: "object" },
      response_mappings: [
        { source_column: "id", target_json_path: "data.id", transform: "identity" },
        { source_column: "name", target_json_path: "data.name", transform: "identity" },
        { source_column: "parent_id", source_alias: "parentId", target_json_path: "data.parentId", transform: "identity" },
      ],
    },
    {
      operation_id: "create",
      parameter_bindings: [
        { source: "body", source_path: "parentId", placeholder: "body_parentId", statement_order: 0 },
        { source: "body", source_path: "name", placeholder: "body_name", statement_order: 0 },
      ],
      statements: [{ order: 0, parameterized_sql: "INSERT INTO t (parent_id, name) VALUES (:body_parentId, :body_name)" }],
      response_derived_mappings: [{ source: "insert_generated_key", evidence_level: "OBSERVED", primary_key: "id", table: "t" }],
    },
    {
      operation_id: "update",
      parameter_bindings: [
        { source: "body", source_path: "id", placeholder: "body_id", statement_order: 0 },
        { source: "body", source_path: "parentId", placeholder: "body_parentId", statement_order: 0 },
        { source: "body", source_path: "name", placeholder: "body_name", statement_order: 0 },
      ],
      statements: [{ order: 0, parameterized_sql: "UPDATE t SET parent_id = :body_parentId, name = :body_name WHERE id = :body_id" }],
    },
    {
      operation_id: "delete",
      parameter_bindings: [{ source: "query", source_path: "id", placeholder: "query_id", statement_order: 0 }],
      statements: [{ order: 0, parameterized_sql: "DELETE FROM t WHERE id = :query_id" }],
    },
  );
  return { apiOperations: apis, databaseOperations: dbs, implementedOperationIds: apis.map((api) => api.operation_id) };
}

const emit = (options = {}, extra = {}) => emitFunctionalPage({ ...fixture(options), routePath: "/category", requestHeaderOverrides: {}, sessionHeader: null, ...extra });
const gapIds = (result) => new Set(result.deviations.map((entry) => entry.gap_id));
const actions = (source) => new Set([...source.matchAll(/data-action="([a-z-]+)"/g)].map((match) => match[1]));

test("无分页列表：无参数数组读驱动页面；列来自 data[].<字段>；没有翻页控件与总数", () => {
  const result = emit();
  assert.equal(result.refusal, null);
  assert.equal(result.driving_operation, "list");
  assert.deepEqual(result.config.list, { path: "/api/tree/list" });
  assert.equal(result.data_endpoint, "/api/tree/list");
  assert.deepEqual(result.config.columns.map((column) => [column.field, column.kind]), [["id", "text"], ["name", "text"], ["parentId", "text"], ["createTime", "datetime"]]);
  assert.equal(result.config.pkField, "id");
  assert.deepEqual([...actions(result.source)].sort(), ["create", "delete", "edit", "form-cancel", "reset", "search"].sort());
  assert.deepEqual(result.controls, ["search", "reset", "create", "create-submit", "edit", "edit-submit", "delete"]);
  for (const forbidden of ["pager", "page-prev", "page-next", "page-input", "\"total\"", "pageNo", "pageParam", "setPage", "lastPage", "firstPage", "setTotal"]) {
    assert.ok(!result.source.includes(forbidden), `无分页页面不应含 ${forbidden}`);
  }
  assert.match(result.source, /body\.data\) \? body\.data : \[\]/, "取数按裸数组读取");
  assert.ok(gapIds(result).has("G3-functional-flat-list-for-tree"));
  assert.ok(gapIds(result).has("G3-functional-batch-delete-missing"), "无批量删除 → 不渲染并记缺口");
  assert.ok(!/batch-delete/.test(result.source));
});

test("无分页列表：过滤形状来自其它已生成的列表形状；提交的参数名集合必须与某个形状完全一致；重置重新加载无参数形状", () => {
  const result = emit({ withCombo: true });
  assert.deepEqual(result.config.shapes, [[], ["parentId"], ["name"], ["createTime"], ["name", "parentId"]], "组合形状在 shapes 里（已生成），但不产生单参数查询项");
  assert.deepEqual(result.config.filters.map((filter) => [filter.name, filter.count]), [["parentId", 1], ["name", 1], ["createTime", 1]]);
  assert.ok(gapIds(result).has("G3-functional-filter-combinations"));
  assert.ok(![...gapIds(result)].some((id) => id.startsWith("G3-functional-filter-skipped-")));
  assert.match(result.source, /CONFIG\.shapes\.some\(\(shape\) => shape\.join\(","\) === key\)/);
  assert.match(result.source, /未发送请求/);
  // 重置：清条件与已应用条件，effect 随 applied 重新加载无参数形状
  assert.match(result.source, /function reset\(\) \{\n    setDraft\(\{\}\);\n    setApplied\(\{\}\);\n    setMessage\(null\);\n  \}/);
  assert.match(result.source, /void load\(applied\);/);
  assert.match(result.source, /useCallback\(async \(filters: Record<string, string\[\]>\)/);
});

test("某个形状没有生成 → 该查询项不渲染", () => {
  const f = fixture();
  const kept = f.apiOperations.filter((api) => api.operation_id !== "list-name");
  const result = emitFunctionalPage({ ...f, apiOperations: kept, implementedOperationIds: kept.map((api) => api.operation_id), routePath: "/p", requestHeaderOverrides: {}, sessionHeader: null });
  assert.deepEqual(result.config.shapes, [[], ["parentId"], ["createTime"]]);
});

test("分页列表与无分页列表并存 → 仍用分页列表（行为不变）", () => {
  const f = fixture();
  const paging = [q("pageNo", { behavior: "pagination_page", examples: [1] }), q("pageSize", { behavior: "pagination_size", examples: [10] })];
  f.apiOperations.push({ operation_id: "paged", method: "GET", path_template: "/api/other/page", request: { parameters: paging } });
  f.databaseOperations.push({
    operation_id: "paged",
    parameter_bindings: [],
    pagination: { total_source: { statement_order: 0 } },
    response_envelope: { data_path: "data.list" },
    response_mappings: [
      { source_column: "id", target_json_path: "data.list[].id", transform: "identity" },
      { source_column: "x", target_json_path: "data.list[].x", transform: "identity" },
    ],
    statements: [],
  });
  f.implementedOperationIds.push("paged");
  const result = emitFunctionalPage({ ...f, routePath: "/p", requestHeaderOverrides: {}, sessionHeader: null });
  assert.equal(result.driving_operation, "paged");
  assert.equal(result.config.list.pageParam, "pageNo");
  assert.match(result.source, /data-testid="pager"/);
  assert.ok(!gapIds(result).has("G3-functional-flat-list-for-tree"));
});

test("分页列表与无分页列表都没有 → 仍然拒绝；多个无参数数组读并列 → 不猜", () => {
  const f = fixture();
  const none = f.apiOperations.filter((api) => !api.operation_id.startsWith("list"));
  const refused = emitFunctionalPage({ ...f, apiOperations: none, implementedOperationIds: none.map((api) => api.operation_id), routePath: "/p", requestHeaderOverrides: {}, sessionHeader: null });
  assert.equal(refused.source, null);
  assert.match(refused.refusal, /无过滤分页列表/);
  assert.match(refused.refusal, /无分页列表/);
  // 无参数数组读缺少 data[].<字段> 映射 → 拒绝
  const noFields = fixture();
  noFields.databaseOperations[0].response_mappings = [];
  const refusedFields = emitFunctionalPage({ ...noFields, routePath: "/p", requestHeaderOverrides: {}, sessionHeader: null });
  assert.equal(refusedFields.source, null);
  // 两个不同路径的无参数数组读，各无兄弟形状 → 并列
  const tie = fixture();
  const only = tie.apiOperations.filter((api) => !api.operation_id.startsWith("list-"));
  tie.apiOperations = only;
  tie.apiOperations.push({ operation_id: "other", method: "GET", path_template: "/api/other/list", request: { parameters: [] } });
  tie.databaseOperations.push(flatDb("other"));
  tie.implementedOperationIds = tie.apiOperations.map((api) => api.operation_id);
  const refusedTie = emitFunctionalPage({ ...tie, routePath: "/p", requestHeaderOverrides: {}, sessionHeader: null });
  assert.equal(refusedTie.source, null);
  assert.match(refusedTie.refusal, /并列/);
  // 带过滤形状更多的那条路径胜出
  const win = emit({ otherFlat: "/api/other/list" });
  assert.equal(win.driving_operation, "list");
});
