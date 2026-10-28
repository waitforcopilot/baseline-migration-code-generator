/**
 * 功能性页面：boolean_to_bit 请求体绑定 → 布尔字段（复选框，提交 JSON 布尔，编辑预填认布尔/0/1）。
 * 没有该绑定的字段与页面生成物不变。
 */

import assert from "node:assert/strict";
import test from "node:test";

import { emitFunctionalPage } from "../src/adapters/nextjs-mysql/emit-functional-page.mjs";

const body = (name, type, examples) => ({ source: "body", name, type, examples });
const listDb = {
  operation_id: "list",
  parameter_bindings: [],
  pagination: { total_source: null },
  response_envelope: { data_path: "data", payload_kind: "array" },
  response_mappings: [
    { source_column: "id", target_json_path: "data[].id", transform: "identity" },
    { source_column: "name", target_json_path: "data[].name", transform: "identity" },
    { source_column: "visible", target_json_path: "data[].visible", transform: "identity" },
  ],
  statements: [],
};

function fixture(withBinding) {
  const flag = withBinding ? { transform: "boolean_to_bit" } : {};
  const apis = [
    { operation_id: "list", method: "GET", path_template: "/api/t/list", request: { parameters: [] } },
    { operation_id: "get", method: "GET", path_template: "/api/t/get", request: { parameters: [{ source: "query", name: "id", type: "number", behavior: "filter", examples: [3] }] } },
    { operation_id: "create", method: "POST", path_template: "/api/t/create", request: { parameters: [body("name", "string", ["n"]), body("visible", "boolean", [true])] } },
    { operation_id: "update", method: "PUT", path_template: "/api/t/update", request: { parameters: [body("id", "number", [1]), body("name", "string", ["n"]), body("visible", "boolean", [true])] } },
  ];
  const dbs = [
    listDb,
    {
      operation_id: "get",
      parameter_bindings: [{ source: "query", source_path: "id", placeholder: "query_id", statement_order: 0 }],
      statements: [{ order: 0, parameterized_sql: "SELECT id, name, visible FROM t WHERE id = :query_id" }],
      response_envelope: { data_path: null, payload_kind: "object" },
      response_mappings: listDb.response_mappings.map((m) => ({ ...m, target_json_path: m.target_json_path.replace("data[]", "data") })),
    },
    {
      operation_id: "create",
      parameter_bindings: [
        { source: "body", source_path: "name", placeholder: "body_name", statement_order: 0 },
        { source: "body", source_path: "visible", placeholder: "body_visible", statement_order: 0, ...flag },
      ],
      statements: [{ order: 0, parameterized_sql: "INSERT INTO t (name, visible) VALUES (:body_name, :body_visible)" }],
      response_derived_mappings: [{ source: "insert_generated_key", evidence_level: "OBSERVED", primary_key: "id", table: "t" }],
    },
    {
      operation_id: "update",
      parameter_bindings: [
        { source: "body", source_path: "id", placeholder: "body_id", statement_order: 0 },
        { source: "body", source_path: "name", placeholder: "body_name", statement_order: 0 },
        { source: "body", source_path: "visible", placeholder: "body_visible", statement_order: 0, ...flag },
      ],
      statements: [{ order: 0, parameterized_sql: "UPDATE t SET name = :body_name, visible = :body_visible WHERE id = :body_id" }],
    },
  ];
  return { apiOperations: apis, databaseOperations: dbs, implementedOperationIds: apis.map((api) => api.operation_id) };
}

const emit = (withBinding) => emitFunctionalPage({ ...fixture(withBinding), routePath: "/t", requestHeaderOverrides: {}, sessionHeader: null });

test("boolean_to_bit 绑定 → 字段 kind/sendAs 为 boolean；页面含复选框、布尔转换与布尔预填", () => {
  const result = emit(true);
  assert.equal(result.refusal, null);
  for (const fields of [result.config.create.fields, result.config.update.fields]) {
    const visible = fields.find((field) => field.name === "visible");
    assert.equal(visible.kind, "boolean");
    assert.equal(visible.sendAs, "boolean");
    assert.equal(fields.find((field) => field.name === "name").kind, "text");
  }
  assert.match(result.source, /type="checkbox"/);
  assert.match(result.source, /body\[field\.name\] = values\[field\.name\] === "true"/);
  assert.match(result.source, /value === true \|\| value === 1 \|\| value === "1" \|\| value === "true" \? "true" : "false"/);
  assert.match(result.source, /event\.target\.checked \? "true" : "false"/);
});

test("没有 boolean_to_bit 绑定 → 无复选框、无布尔分支，字段为文本", () => {
  const result = emit(false);
  assert.equal(result.refusal, null);
  assert.equal(result.config.create.fields.find((field) => field.name === "visible").kind, "text");
  for (const marker of ["checkbox", "\"boolean\"", "checked"]) {
    assert.ok(!result.source.includes(marker), `不应含 ${marker}`);
  }
});

test("无绑定时 buildBody 与预填保持原样（for 循环后直接取 raw；预填直接走 datetime/字符串分支）", () => {
  const source = emit(false).source;
  assert.ok(source.includes('    for (const field of fields) {\n      const raw = values[field.name] ?? "";'));
  assert.ok(source.includes('        const value = body.data?.[field.name];\n        values[field.name] = field.kind === "datetime"'));
  assert.ok(source.includes('              {field.label}\n              {field.kind === "textarea" ? ('));
});
