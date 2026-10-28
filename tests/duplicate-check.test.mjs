/**
 * 写前读(read_before_write)的方向：INSERT/UPDATE 前、WHERE 与写语句绑定同一组值的 SELECT 是"重名/存在性检查"。
 * 采集观察到的是它"没命中"后继续写：命中行 → 501 duplicate（NOT_PROVEN），没命中 → 继续写。
 * 目标键读取（id = :x）仍是旧守卫：查不到行 → 501 absence。夹具按 demo02 Run-17 Spec 的形状构造。
 */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

import { emitRouteFile, isDuplicateCheckRead, isReferenceExistenceRead, refusalReasons } from "../src/adapters/nextjs-mysql/emit-route.mjs";

const SESSION = { user_id: { source: "request_header", header: "x-session-user-id" } };
const NOW = { tolerance_ms: 2000, db_wall_clock_utc_offset_minutes: 480, utc_offset_evidence_level: "DERIVED" };
const b = (statement_order, extra) => ({ statement_order, ...extra });
const tenant = (order) => b(order, { source: "header", source_path: "tenant-id", placeholder: "header_tenant_id", value: "1" });
const nameB = (order) => b(order, { source: "body", source_path: "name", placeholder: "body_name" });
const parentB = (order) => b(order, { source: "body", source_path: "parentId", placeholder: "body_parentId" });
const idB = (order) => b(order, { source: "body", source_path: "id", placeholder: "body_id" });
const nowB = (order) => b(order, { source: "server", source_path: "statement_time", placeholder: "server_now", transform: "server_now", transform_args: { ...NOW } });
const userB = (order) => b(order, { source: "session", source_path: "data.user.id", placeholder: "session_user_id", value: null });

const DUP = "SELECT id, name FROM t WHERE deleted = 0 AND (parent_id = :body_parentId AND name = :body_name) AND tenant_id = :header_tenant_id";
const INSERT = "INSERT INTO t (name, parent_id, create_time, creator, tenant_id) VALUES (:body_name, :body_parentId, :server_now, :session_user_id, :header_tenant_id)";

function base(operation_id, statements, parameter_bindings, derived) {
  return {
    operation_id,
    completeness: { binding_complete: true },
    statements,
    parameter_bindings,
    response_derived_mappings: [derived],
    response_envelope: { data_path: null, payload_path: "data", payload_kind: "scalar", constants: { code: 0, msg: "" } },
    result_assembly: { root_statement_order: null },
    transaction: { mode: "autocommit_each_statement", evidence_level: "DERIVED" },
    pagination: { total_source: null },
  };
}

function createOperation({ readSql = DUP } = {}) {
  return base(
    "create",
    [
      { order: 0, role: "read_before_write_role_unknown", parameterized_sql: readSql },
      { order: 1, role: "write", parameterized_sql: INSERT },
    ],
    [parentB(0), nameB(0), tenant(0), nameB(1), parentB(1), nowB(1), userB(1), tenant(1)],
    { target_json_path: "data", source: "insert_generated_key", statement_order: 1, evidence_level: "OBSERVED" },
  );
}

function updateOperation() {
  return base(
    "update",
    [
      { order: 0, role: "read_before_write_role_unknown", parameterized_sql: "SELECT id FROM t WHERE id = :body_id AND deleted = 0 AND tenant_id = :header_tenant_id" },
      { order: 1, role: "read_before_write_role_unknown", parameterized_sql: "SELECT id FROM t WHERE id = :body_parentId AND deleted = 0 AND tenant_id = :header_tenant_id" },
      { order: 2, role: "read_before_write_role_unknown", parameterized_sql: DUP },
      {
        order: 3,
        role: "write",
        parameterized_sql: "UPDATE t SET name = :body_name, parent_id = :body_parentId, update_time = :server_now, updater = :session_user_id WHERE id = :body_id AND deleted = 0 AND tenant_id = :header_tenant_id",
      },
    ],
    [idB(0), tenant(0), parentB(1), tenant(1), parentB(2), nameB(2), tenant(2), nameB(3), parentB(3), idB(3), tenant(3), nowB(3), userB(3)],
    { target_json_path: "data", source: "success_flag_constant", value: true, sample_count: 1, evidence_level: "OBSERVED" },
  );
}

const API = {
  create: { operation_id: "create", method: "POST", path_template: "/api/c", request: { parameters: [] } },
  update: { operation_id: "update", method: "PUT", path_template: "/api/u", request: { parameters: [] } },
};
const emit = (operation, method) =>
  emitRouteFile({ method, operations: [operation], apiById: new Map([[operation.operation_id, API[operation.operation_id]]]), session: SESSION });

async function load(source, rowsets) {
  const dir = mkdtempSync(join(tmpdir(), "dup-check-"));
  writeFileSync(
    join(dir, "db.ts"),
    `export type BindValue = string | number | boolean | null;
export const calls: { kind: string; sql: string; args: BindValue[] }[] = [];
const rowsets: Record<string, unknown>[][] = ${JSON.stringify(rowsets)};
let next = 0;
export async function runQuery(sql: string, args: BindValue[]) { calls.push({ kind: "query", sql, args }); return rowsets[next++] ?? []; }
export async function runWrite(sql: string, args: BindValue[]) { calls.push({ kind: "write", sql, args }); return { insertId: 96, affectedRows: 1 }; }
`,
  );
  writeFileSync(join(dir, "clock.ts"), `export function now(): Date { return new Date("2026-10-19T09:29:19.042Z"); }\n`);
  writeFileSync(join(dir, "route.ts"), source.replace('"@/lib/db"', '"./db.ts"').replace('"@/lib/clock"', '"./clock.ts"'));
  return {
    route: await import(pathToFileURL(join(dir, "route.ts")).href),
    db: await import(pathToFileURL(join(dir, "db.ts")).href),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

const HEADERS = { "tenant-id": "1", "x-session-user-id": "9001", "content-type": "application/json" };
const request = (method, body) => new Request("http://t/api", { method, headers: HEADERS, body: JSON.stringify(body) });

test("重名检查方向：命中行 → 501 duplicate（NOT_PROVEN）且 0 次写", async () => {
  const { source, refused } = emit(createOperation(), "POST");
  assert.deepEqual(refused, []);
  const { route, db, cleanup } = await load(source, [[{ id: 5 }]]);
  try {
    const response = await route.POST(request("POST", { parentId: 0, name: "dup" }));
    assert.equal(response.status, 501);
    const body = await response.json();
    assert.equal(body.error, "duplicate response not observed");
    assert.equal(body.evidence_level, "NOT_PROVEN");
    assert.deepEqual(db.calls.map((call) => call.kind), ["query"]);
    assert.deepEqual(db.calls[0].args, [0, "dup", "1"]);
  } finally {
    cleanup();
  }
});

test("重名检查方向：没命中 → 继续 INSERT 并返回 insertId", async () => {
  const { source } = emit(createOperation(), "POST");
  const { route, db, cleanup } = await load(source, [[]]);
  try {
    const response = await route.POST(request("POST", { parentId: 0, name: "fresh" }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { code: 0, msg: "", data: 96 });
    assert.deepEqual(db.calls.map((call) => call.kind), ["query", "write"]);
    assert.equal(db.calls[1].args[0], "fresh");
  } finally {
    cleanup();
  }
});

test("update：目标/父行读取仍是旧守卫（无行 → 501 absence），重名读取是新方向", async () => {
  const { source, refused } = emit(updateOperation(), "PUT");
  assert.deepEqual(refused, []);
  const body = { id: 97, parentId: 96, name: "n" };
  // 目标行不存在
  let loaded = await load(source, [[]]);
  try {
    const response = await loaded.route.PUT(request("PUT", body));
    assert.equal(response.status, 501);
    assert.equal((await response.json()).error, "absence response not observed");
    assert.equal(loaded.db.calls.length, 1);
  } finally {
    loaded.cleanup();
  }
  // 父行不存在
  loaded = await load(source, [[{ id: 97 }], []]);
  try {
    const response = await loaded.route.PUT(request("PUT", body));
    assert.equal((await response.json()).error, "absence response not observed");
    assert.equal(loaded.db.calls.length, 2);
  } finally {
    loaded.cleanup();
  }
  // 重名命中
  loaded = await load(source, [[{ id: 97 }], [{ id: 96 }], [{ id: 8 }]]);
  try {
    const response = await loaded.route.PUT(request("PUT", body));
    assert.equal((await response.json()).error, "duplicate response not observed");
    assert.equal(loaded.db.calls.filter((call) => call.kind === "write").length, 0);
  } finally {
    loaded.cleanup();
  }
  // 重名没命中 → 写
  loaded = await load(source, [[{ id: 97 }], [{ id: 96 }], []]);
  try {
    const response = await loaded.route.PUT(request("PUT", body));
    assert.deepEqual(await response.json(), { code: 0, msg: "", data: true });
    assert.deepEqual(loaded.db.calls.map((call) => call.kind), ["query", "query", "query", "write"]);
  } finally {
    loaded.cleanup();
  }
});

test("方向判定：只有 WHERE 与写语句绑定同一组值才算重名检查", () => {
  const create = createOperation();
  assert.equal(isDuplicateCheckRead(create, create.statements[0]), true);
  const update = updateOperation();
  assert.equal(isDuplicateCheckRead(update, update.statements[0]), false); // 目标键
  assert.equal(isDuplicateCheckRead(update, update.statements[1]), false); // id = parentId：列对不上
  assert.equal(isDuplicateCheckRead(update, update.statements[2]), true);
  // 绑定来源不同（写入的是 body.name，检查的却是 query.name）→ 不是同一组值
  const other = createOperation();
  other.parameter_bindings = other.parameter_bindings.map((entry) =>
    entry.statement_order === 0 && entry.placeholder === "body_name" ? { ...entry, source: "query" } : entry,
  );
  assert.equal(isDuplicateCheckRead(other, other.statements[0]), false);
  // 聚合（COUNT 恒有一行）、OR、LIKE 都判不了
  for (const sql of [
    "SELECT COUNT(*) AS total FROM t WHERE name = :body_name AND tenant_id = :header_tenant_id",
    "SELECT id FROM t WHERE name = :body_name OR parent_id = :body_parentId",
    "SELECT id FROM t WHERE name LIKE :body_name",
    "SELECT id FROM t WHERE tenant_id = :header_tenant_id",
  ]) {
    const operation = createOperation({ readSql: sql });
    assert.equal(isDuplicateCheckRead(operation, operation.statements[0]), false, sql);
  }
});

test("方向判定不了：INSERT 前的读语句不是重名检查 → 拒绝生成并写清原因", () => {
  const operation = createOperation({ readSql: "SELECT id FROM t WHERE id = :body_parentId AND tenant_id = :header_tenant_id" });
  const reasons = refusalReasons(operation, API.create, { sessionUserHeader: "x-session-user-id" });
  assert.ok(reasons.some((reason) => /INSERT 前的读语句 #0 的方向判定不了/.test(reason)), reasons.join("|"));
  const { source, refused } = emit(operation, "POST");
  assert.equal(refused.length, 1);
  assert.equal(source, null, "拒绝的操作不得生成路由文件");
});

test("单 INSERT 且无前置读：生成物不含任何读守卫", () => {
  const operation = createOperation();
  operation.statements = [operation.statements[1]];
  operation.parameter_bindings = operation.parameter_bindings.filter((entry) => entry.statement_order === 1).map((entry) => ({ ...entry, statement_order: 0 }));
  operation.statements[0] = { ...operation.statements[0], order: 0 };
  operation.response_derived_mappings = [{ target_json_path: "data", source: "insert_generated_key", statement_order: 0, evidence_level: "OBSERVED" }];
  const { source, refused } = emit(operation, "POST");
  assert.deepEqual(refused, []);
  assert.ok(!/duplicate response|absence response|runQuery\(/.test(source.replace(/import[^\n]*\n/g, "")));
});

// ---- 修改自身排除：选择列表含 id 且 UPDATE 以 body.id 定位 ----
const POST_DUP = "SELECT id, name, code FROM t WHERE deleted = 0 AND (code = :body_code) AND tenant_id = :header_tenant_id";
const codeB = (order) => b(order, { source: "body", source_path: "code", placeholder: "body_code" });

function postUpdateOperation({ readSql = POST_DUP } = {}) {
  return base(
    "update",
    [
      { order: 0, role: "read_before_write_role_unknown", parameterized_sql: readSql },
      {
        order: 1,
        role: "write",
        parameterized_sql: "UPDATE t SET code = :body_code, update_time = :server_now WHERE id = :body_id AND deleted = 0 AND tenant_id = :header_tenant_id",
      },
    ],
    [codeB(0), tenant(0), codeB(1), nowB(1), idB(1), tenant(1)],
    { target_json_path: "data", source: "success_flag_constant", value: true, sample_count: 1, evidence_level: "OBSERVED" },
  );
}

test("修改自身排除：update 且选择列表含 id → 生成的守卫排除自身并带 DERIVED 注释", () => {
  const { source, refused } = emit(postUpdateOperation(), "PUT");
  assert.deepEqual(refused, []);
  assert.ok(source.includes('rows0.filter((row) => String(row["id"]) !== String(body["id"])).length > 0'), source);
  assert.ok(source.includes("命中行就是被修改的行自身不算重复（DERIVED：Run-134 观察到编码不变的修改成功"));
  assert.ok(!/if \(rows0\.length > 0\)/.test(source));
});

test("修改自身排除：只命中自身 → 继续写；命中其他行 → 仍 501 且 0 次写", async () => {
  const { source } = emit(postUpdateOperation(), "PUT");
  const body = { id: 97, code: "c1" };
  let loaded = await load(source, [[{ id: 97, name: "n", code: "c1" }]]);
  try {
    const response = await loaded.route.PUT(request("PUT", body));
    assert.equal(response.status, 200);
    assert.deepEqual(loaded.db.calls.map((call) => call.kind), ["query", "write"]);
  } finally {
    loaded.cleanup();
  }
  // id 以字符串形式返回也算自身
  loaded = await load(source, [[{ id: "97" }]]);
  try {
    assert.equal((await loaded.route.PUT(request("PUT", body))).status, 200);
  } finally {
    loaded.cleanup();
  }
  loaded = await load(source, [[{ id: 8, code: "c1" }]]);
  try {
    const response = await loaded.route.PUT(request("PUT", body));
    assert.equal(response.status, 501);
    assert.equal((await response.json()).error, "duplicate response not observed");
    assert.deepEqual(loaded.db.calls.map((call) => call.kind), ["query"]);
  } finally {
    loaded.cleanup();
  }
  // 自身 + 其他行同时命中 → 仍重复
  loaded = await load(source, [[{ id: 97 }, { id: 8 }]]);
  try {
    assert.equal((await loaded.route.PUT(request("PUT", body))).status, 501);
  } finally {
    loaded.cleanup();
  }
});

test("修改自身排除不适用：create 与选择列表不含 id 时保持原守卫", () => {
  const create = emit(createOperation(), "POST").source;
  assert.ok(create.includes("if (rows0.length > 0) {"));
  assert.ok(!create.includes("命中行就是被修改的行自身"));
  const noId = emit(postUpdateOperation({ readSql: "SELECT name, code FROM t WHERE deleted = 0 AND (code = :body_code) AND tenant_id = :header_tenant_id" }), "PUT").source;
  assert.ok(noId.includes("if (rows0.length > 0) {"));
  assert.ok(!noId.includes("命中行就是被修改的行自身"));
});

test("引用存在性检查：读别表、WHERE 值正是 INSERT 写进某列的同一请求字段 → 允许生成；命中才继续，没命中 501 且不写", async () => {
  const operation = createOperation({ readSql: "SELECT id, name FROM t_parent WHERE kind = :body_name AND deleted = 0" });
  // t_parent 不是本操作写的表（INSERT 写 t），:body_name 被 INSERT 写进 t 的某列
  assert.equal(isReferenceExistenceRead(operation, operation.statements[0]), true);
  assert.equal(isDuplicateCheckRead(operation, operation.statements[0]), false);
  assert.ok(!refusalReasons(operation, API.create, { sessionUserHeader: "x-session-user-id" }).some((reason) => /方向判定不了/.test(reason)));
  const { source, refused } = emit(operation, "POST");
  assert.equal(refused.length, 0);
  assert.match(source, /absence response not observed/);
  // 反例：读的是本操作写的表（同表）、WHERE 值不是被写入的字段、聚合、header-only
  const same = createOperation({ readSql: "SELECT id FROM t WHERE parent = :body_parentId" });
  assert.equal(isReferenceExistenceRead(same, same.statements[0]), false);
  for (const sql of [
    "SELECT id FROM t_parent WHERE kind = :body_other",
    "SELECT COUNT(*) AS total FROM t_parent WHERE kind = :body_name",
    "SELECT id FROM t_parent WHERE tenant_id = :header_tenant_id",
    "SELECT id FROM t_parent WHERE kind LIKE :body_name",
  ]) {
    const op = createOperation({ readSql: sql });
    assert.equal(isReferenceExistenceRead(op, op.statements[0]), false, sql);
  }
});

test("引用存在性检查（运行时）：读到行 → 继续写并返回生成主键；读不到 → 501 且 0 次写", async () => {
  const operation = createOperation({ readSql: "SELECT id, name FROM t_parent WHERE kind = :body_name AND deleted = 0" });
  const { source, refused } = emit(operation, "POST");
  assert.deepEqual(refused, []);
  // 命中：引用的对象存在 → 写
  let loaded = await load(source, [[{ id: 7, name: "p" }]]);
  try {
    const response = await loaded.route.POST(request("POST", { parentId: 0, name: "p" }));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { code: 0, msg: "", data: 96 });
    assert.deepEqual(loaded.db.calls.map((call) => call.kind), ["query", "write"]);
  } finally {
    loaded.cleanup();
  }
  // 没命中：引用的对象不存在 → 501，不写
  loaded = await load(source, [[]]);
  try {
    const response = await loaded.route.POST(request("POST", { parentId: 0, name: "missing" }));
    assert.equal(response.status, 501);
    assert.equal((await response.json()).evidence_level, "NOT_PROVEN");
    assert.deepEqual(loaded.db.calls.map((call) => call.kind), ["query"]);
  } finally {
    loaded.cleanup();
  }
});
