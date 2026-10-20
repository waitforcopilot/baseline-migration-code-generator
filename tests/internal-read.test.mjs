/**
 * 写操作里的 read_after_write 内部读：仅当结果不被 result_assembly / 响应映射 / 后续绑定引用时才省略执行。
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";

import { emitRouteFile, refusalReasons, skippableInternalReads } from "../src/adapters/nextjs-mysql/emit-route.mjs";
import { CREATE_API, SESSION, multiInsertOperation } from "./fixtures/multi-insert-ops.mjs";

const at = (order, extra) => ({ statement_order: order, ...extra });
const API = { operation_id: "up", method: "PUT", path_template: "/api/u", request: { parameters: [] } };

/** demo03 update 形状：#0 写前读、#1 写、#2 read_after_write、#3 写、#4 read_after_write、#5 写。 */
function updateOperation() {
  const tenant = (order) => at(order, { source: "header", source_path: "tenant-id", placeholder: "header_tenant_id", value: "1" });
  return {
    operation_id: "up",
    completeness: { binding_complete: true },
    statements: [
      { order: 0, role: "read_before_write_role_unknown", parameterized_sql: "SELECT id FROM stu WHERE id = :body_id AND deleted = 0 AND tenant_id = :header_tenant_id" },
      { order: 1, role: "write", parameterized_sql: "UPDATE stu SET name = :body_name WHERE id = :body_id AND tenant_id = :header_tenant_id" },
      { order: 2, role: "read_after_write", parameterized_sql: "SELECT id FROM course WHERE student_id = :body_sid AND tenant_id = :header_tenant_id" },
      { order: 3, role: "write", parameterized_sql: "UPDATE course SET name = :body_cname WHERE id = :body_cid AND tenant_id = :header_tenant_id" },
      { order: 4, role: "read_after_write", parameterized_sql: "SELECT id FROM grade WHERE id = :body_gid AND tenant_id = :header_tenant_id" },
      { order: 5, role: "write", parameterized_sql: "UPDATE grade SET name = :body_gname WHERE id = :body_gid AND tenant_id = :header_tenant_id" },
    ],
    parameter_bindings: [
      at(0, { source: "body", source_path: "id", placeholder: "body_id" }),
      tenant(0),
      at(1, { source: "body", source_path: "name", placeholder: "body_name" }),
      at(1, { source: "body", source_path: "id", placeholder: "body_id" }),
      tenant(1),
      at(2, { source: "body", source_path: "courses[0].studentId", placeholder: "body_sid" }),
      tenant(2),
      at(3, { source: "body", source_path: "courses[0].name", placeholder: "body_cname" }),
      at(3, { source: "body", source_path: "courses[0].id", placeholder: "body_cid" }),
      tenant(3),
      at(4, { source: "body", source_path: "grade.id", placeholder: "body_gid" }),
      tenant(4),
      at(5, { source: "body", source_path: "grade.name", placeholder: "body_gname" }),
      at(5, { source: "body", source_path: "grade.id", placeholder: "body_gid" }),
      tenant(5),
    ],
    response_mappings: [],
    response_derived_mappings: [{ target_json_path: "data", source: "success_flag_constant", value: true, sample_count: 1, evidence_level: "OBSERVED" }],
    response_envelope: { data_path: null, payload_path: "data", payload_kind: "scalar", constants: { code: 0, msg: "" } },
    result_assembly: { root_statement_order: null, root_target_json_path: null, evidence_level: "NOT_APPLICABLE", relations: [] },
    transaction: { mode: "autocommit_each_statement", evidence_level: "DERIVED" },
    pagination: { total_source: null },
  };
}

const emit = (operation) => emitRouteFile({ method: "PUT", operations: [operation], apiById: new Map([["up", API]]), session: SESSION });
const refuse = (operation) => refusalReasons(operation, API, { sessionUserHeader: "x-session-user-id" });

test("无引用的 read_after_write：生成，路由不含该 SELECT，含跳过注释，写前读照旧", () => {
  const operation = updateOperation();
  assert.deepEqual([...skippableInternalReads(operation).keys()], [2, 4]);
  const { source, refused } = emit(operation);
  assert.deepEqual(refused, []);
  assert.doesNotMatch(source, /FROM course WHERE student_id/);
  assert.doesNotMatch(source, /FROM grade WHERE id/);
  assert.match(source, /\/\/ 跳过 statement_order 2：/);
  assert.match(source, /\/\/ 跳过 statement_order 4：/);
  assert.match(source, /SELECT id FROM stu WHERE id/, "read_before_write 仍执行");
  assert.match(source, /UPDATE course SET/);
  assert.match(source, /UPDATE grade SET/);
  assert.match(source, /status: 501/, "写前读缺行仍 501");
});

test("被 result_assembly 引用（根语句或 relations）-> 仍拒绝", () => {
  const root = updateOperation();
  root.result_assembly = { root_statement_order: 2, evidence_level: "OBSERVED", relations: [] };
  assert.ok(refuse(root).some((reason) => /读语句 #2 的角色 read_after_write/.test(reason)));
  const relation = updateOperation();
  relation.result_assembly.relations = [{ parent_statement_order: 0, child_statement_order: 4 }];
  const reasons = refuse(relation);
  assert.ok(reasons.some((reason) => /读语句 #4/.test(reason)));
  assert.ok(!reasons.some((reason) => /读语句 #2/.test(reason)));
  assert.equal(emit(root).source, null);
});

test("被响应映射引用 -> 仍拒绝", () => {
  const operation = updateOperation();
  operation.response_mappings = [{ target_json_path: "data.x", source_column: "id", statement_order: 2 }];
  assert.ok(refuse(operation).some((reason) => /读语句 #2/.test(reason)));
});

test("被后续绑定引用（from_statement_order）-> 仍拒绝", () => {
  const operation = updateOperation();
  operation.parameter_bindings.push(at(3, { source: "server", source_path: "x", placeholder: "x", transform: "from_row", from_statement_order: 2 }));
  assert.ok(refuse(operation).some((reason) => /读语句 #2/.test(reason)));
  assert.equal(emit(operation).source, null);
});

test("其他角色的读 / 没有写语句的操作不被省略", () => {
  const unknownRole = updateOperation();
  unknownRole.statements[2].role = "something_else";
  assert.ok(refuse(unknownRole).some((reason) => /读语句 #2/.test(reason)));
  const readOnly = updateOperation();
  readOnly.statements = [readOnly.statements[2]];
  assert.equal(skippableInternalReads(readOnly).size, 0);
});

test("既有多 INSERT 生成物不变（黄金文件）", () => {
  const { source, refused } = emitRouteFile({ method: "POST", operations: [multiInsertOperation()], apiById: new Map([["create", CREATE_API]]), session: SESSION });
  assert.deepEqual(refused, []);
  assert.equal(source, readFileSync(new URL("./fixtures/golden/multi-insert-route.ts", import.meta.url), "utf8"));
});
