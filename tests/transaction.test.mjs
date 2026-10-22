/**
 * T-A：Spec 标 transaction.mode=single_transaction 的写操作在同一连接、同一事务里执行。
 * - 生成物：事务包装、连接传递、501 守卫以 Rollback 返回；autocommit_each_statement / 无字段的生成物逐字节不变。
 * - 运行：用**真实生成的 db 模块**（scaffold.dbModule）加驱动桩（假 mysql2），记录 begin / execute / commit / rollback / release 的顺序，
 *   让第 N 次 execute 抛错，断言 rollback 被调用、commit 未被调用、release 在 rollback 之后。
 * 不连任何数据库；真实 MySQL 上的故障注入见 code-generator 的 docs/migration-progress.md。
 */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

import { emitRouteFile } from "../src/adapters/nextjs-mysql/emit-route.mjs";
import { dbModule } from "../src/adapters/nextjs-mysql/scaffold.mjs";
import { CREATE_API, SESSION, multiInsertOperation } from "./fixtures/multi-insert-ops.mjs";

const SERVER_NOW_ARGS = { tolerance_ms: 2000, db_wall_clock_utc_offset_minutes: 480, utc_offset_evidence_level: "DERIVED" };
const TX = { mode: "single_transaction", evidence_level: "DERIVED" };
const ENV = { host: "TX_T_HOST", port: "TX_T_PORT", user: "TX_T_USER", password: "TX_T_PASSWORD", database: "TX_T_DB" };

const applies = (lengths) => ({
  basis: "observed_request_body_array_length",
  evidence_level: "OBSERVED",
  conditions: [{ array_path: "courses", observed_lengths: lengths }],
  all_observed_lengths: { courses: [1, 2] },
});

/** 学生 + 课程（1 行：语句 1；2 行：语句 3 一条多行 INSERT）+ 班级；课程/班级的外键来自主 INSERT 的 insertId。 */
function conditionalCreate(transaction = TX) {
  const operation = multiInsertOperation();
  operation.statements[1].applies_when = applies([1]);
  const tail = "create_time, update_time, creator, updater, tenant_id) VALUES";
  const values = ":server_now, :server_now, :session_user_id, :session_user_id, :header_tenant_id)";
  operation.statements.push({
    order: 3,
    role: "write",
    parameterized_sql: `INSERT INTO course (student_id, name, score, ${tail} (:last_insert_id_stu, :body_d0_name, :body_d0_score, ${values},(:last_insert_id_stu, :body_d1_name, :body_d1_score, ${values}`,
    applies_when: applies([2]),
  });
  const at = (extra) => ({ statement_order: 3, ...extra });
  operation.parameter_bindings.push(
    at({ source: "body", source_path: "courses[0].name", placeholder: "body_d0_name" }),
    at({ source: "body", source_path: "courses[0].score", placeholder: "body_d0_score" }),
    at({ source: "body", source_path: "courses[1].name", placeholder: "body_d1_name" }),
    at({ source: "body", source_path: "courses[1].score", placeholder: "body_d1_score" }),
    at({ source: "header", source_path: "tenant-id", placeholder: "header_tenant_id", value: "1" }),
    at({ source: "server", source_path: "statement_time", placeholder: "server_now", transform: "server_now", transform_args: { ...SERVER_NOW_ARGS } }),
    at({ source: "session", source_path: "data.user.id", placeholder: "session_user_id", value: null }),
    at({ source: "server", source_path: "last_insert_id", placeholder: "last_insert_id_stu", transform: "last_insert_id_of_statement", table: "stu", evidence_level: "DERIVED", from_statement_order: 0 }),
  );
  if (transaction === null) delete operation.transaction;
  else operation.transaction = transaction;
  return operation;
}

/** 写前读（角色未证明）+ 两条软删写：先 SELECT，查不到 501，查到后依次 UPDATE 两张表。 */
function deleteOperation(transaction = TX) {
  const b = (order, extra) => ({ statement_order: order, ...extra });
  const common = (order) => [
    b(order, { source: "query", source_path: "id", placeholder: "query_id" }),
    b(order, { source: "header", source_path: "tenant-id", placeholder: "header_tenant_id", value: "1" }),
  ];
  const writeCommon = (order) => [
    ...common(order),
    b(order, { source: "server", source_path: "statement_time", placeholder: "server_now", transform: "server_now", transform_args: { ...SERVER_NOW_ARGS } }),
    b(order, { source: "session", source_path: "data.user.id", placeholder: "session_user_id", value: null }),
  ];
  const operation = {
    operation_id: "delete",
    completeness: { binding_complete: true },
    statements: [
      { order: 0, role: "read_before_write_role_unknown", parameterized_sql: "SELECT id FROM stu WHERE id = :query_id AND deleted = 0 AND tenant_id = :header_tenant_id" },
      { order: 1, role: "write", parameterized_sql: "UPDATE stu SET update_time = :server_now, updater = :session_user_id, deleted = 1 WHERE id = :query_id AND deleted = 0 AND tenant_id = :header_tenant_id" },
      { order: 2, role: "write", parameterized_sql: "UPDATE course SET update_time = :server_now, updater = :session_user_id, deleted = 1 WHERE student_id = :query_id AND deleted = 0 AND tenant_id = :header_tenant_id" },
    ],
    parameter_bindings: [...common(0), ...writeCommon(1), ...writeCommon(2)],
    response_derived_mappings: [{ target_json_path: "data", source: "success_flag_constant", value: true, sample_count: 1, evidence_level: "OBSERVED" }],
    response_envelope: { data_path: null, payload_path: "data", payload_kind: "scalar", constants: { code: 0, msg: "" } },
    result_assembly: { root_statement_order: null },
    pagination: { total_source: null },
  };
  if (transaction !== null) operation.transaction = transaction;
  return operation;
}

const DELETE_API = { operation_id: "delete", method: "DELETE", path_template: "/api/d", request: { parameters: [{ source: "query", name: "id" }] } };
const emitCreate = (operation) => emitRouteFile({ method: "POST", operations: [operation], apiById: new Map([["create", CREATE_API]]), session: SESSION });
const emitDelete = (operation) => emitRouteFile({ method: "DELETE", operations: [operation], apiById: new Map([["delete", DELETE_API]]), session: SESSION });

// ---------------- 驱动桩 ----------------

const FAKE_MYSQL = `
const state = globalThis.__txFake;
function makeConn() {
  return {
    async beginTransaction() { state.events.push("begin"); if (state.failBegin) throw new Error("begin boom"); },
    async execute(sql, args) {
      state.executeCount += 1;
      state.events.push("execute:" + sql.slice(0, 22));
      state.calls.push({ sql, args });
      if (state.failAt === state.executeCount) throw new Error("injected failure at execute #" + state.executeCount);
      return state.respond(sql, state.executeCount);
    },
    async commit() { state.events.push("commit"); if (state.failCommit) throw new Error("commit boom"); },
    async rollback() { state.events.push("rollback"); if (state.failRollback) throw new Error("rollback boom"); },
    release() { state.events.push("release"); },
    destroy() { state.events.push("destroy"); },
  };
}
export default {
  createPool() {
    return {
      async getConnection() { state.events.push("getConnection"); return makeConn(); },
      async execute(sql, args) {
        state.events.push("pool.execute:" + sql.slice(0, 22));
        state.calls.push({ sql, args, pool: true });
        return state.respond(sql, ++state.executeCount);
      },
    };
  },
};
`;

/** 加载生成的 db 模块 + 路由；respond(sql, n) 返回 [rowsOrHeader]。 */
async function load(routeSource, { failAt = null, failBegin = false, failCommit = false, failRollback = false, respond } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "tx-route-"));
  const state = {
    events: [],
    calls: [],
    executeCount: 0,
    failAt,
    failBegin,
    failCommit,
    failRollback,
    respond: respond ?? ((sql, n) => (/^\s*SELECT/i.test(sql) ? [[{ id: 1 }]] : [{ insertId: n === 1 ? 4242 : 0, affectedRows: 1 }])),
  };
  globalThis.__txFake = state;
  for (const [key, value] of Object.entries({ TX_T_HOST: "h", TX_T_PORT: "1", TX_T_USER: "u", TX_T_PASSWORD: "", TX_T_DB: "d" })) process.env[key] = value;
  writeFileSync(join(dir, "fakemysql.mjs"), FAKE_MYSQL);
  writeFileSync(join(dir, "db.ts"), dbModule(ENV).replace('"mysql2/promise"', '"./fakemysql.mjs"'));
  writeFileSync(join(dir, "clock.ts"), `export function now(): Date { return new Date("2026-10-19T09:29:19.042Z"); }\n`);
  writeFileSync(join(dir, "route.ts"), routeSource.replace('"@/lib/db"', '"./db.ts"').replace('"@/lib/clock"', '"./clock.ts"'));
  const route = await import(pathToFileURL(join(dir, "route.ts")).href);
  return { route, state, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const HEADERS = { "tenant-id": "1", "x-session-user-id": "142", "content-type": "application/json" };
const row = (n) => ({ name: `crs-${n}`, score: String(80 + n) });
const createRequest = (rows) =>
  new Request("http://t/api/c", {
    method: "POST",
    headers: HEADERS,
    body: JSON.stringify({ name: "stu-a", birthday: "1696122951237", courses: rows, grade: { name: "cls-a" } }),
  });
const deleteRequest = () => new Request("http://t/api/d?id=7", { method: "DELETE", headers: HEADERS });
const withoutSql = (events) => events.map((event) => event.replace(/^(pool\.)?execute:.*/, (m, p) => (p ? "pool.execute" : "execute")));

// ---------------- 生成物 ----------------

test("single_transaction：语句整体在 withTransaction 里，每条语句传同一个 conn，501 以 Rollback 返回", () => {
  const { source, refused } = emitCreate(conditionalCreate());
  assert.deepEqual(refused, []);
  assert.match(source, /import \{ runQuery, runWrite, withTransaction, Rollback, type BindValue \} from "@\/lib\/db";/);
  assert.match(source, /return await withTransaction\(async \(conn\) => \{/);
  assert.match(source, /NOT_PROVEN/);
  // 三类写语句（主 INSERT、条件语句 1 行、班级、条件语句 2 行）都带 conn
  const calls = source.match(/runWrite\(/g) ?? [];
  assert.equal(calls.length, 4);
  assert.equal((source.match(/^\s+conn,$/gm) ?? []).length, 4);
  // 条件语句落在 withTransaction 回调里，且在回调之后没有任何 runWrite
  const start = source.indexOf("withTransaction(async");
  assert.ok(start > 0);
  assert.ok(source.indexOf("if (applies1) {") > start);
  assert.ok(source.indexOf("if (applies3) {", start) > start);
  assert.equal(source.slice(0, start).includes("runWrite("), false);
  // insertId 取自同一连接上的 write0
  assert.match(source, /\[write0\.insertId,/);
});

test("single_transaction 的写前读与 501 守卫：读也带 conn，守卫返回 Rollback（先回滚）", () => {
  const { source, refused } = emitDelete(deleteOperation());
  assert.deepEqual(refused, []);
  const start = source.indexOf("withTransaction(async");
  assert.ok(start > 0);
  assert.ok(source.indexOf("await runQuery(", start) > start);
  assert.match(source, /return new Rollback\(Response\.json\(\n\s+\{ error: "absence response not observed"/);
  // 回调内没有裸的 501 Response 返回（守卫都是 Rollback）
  const inside = source.slice(start);
  assert.equal((inside.match(/status: 501/g) ?? []).length, (inside.match(/new Rollback\(Response\.json/g) ?? []).length);
});

test("autocommit_each_statement 与没有 transaction 字段：生成物逐字节相同，且不含事务代码", () => {
  for (const [build, emit] of [[conditionalCreate, emitCreate], [deleteOperation, emitDelete]]) {
    const auto = emit(build({ mode: "autocommit_each_statement", evidence_level: "DERIVED" })).source;
    const none = emit(build(null)).source;
    assert.equal(auto, none);
    assert.equal(/withTransaction|Rollback|conn,/.test(auto), false);
    assert.match(auto, /import \{ runQuery, runWrite, type BindValue \} from "@\/lib\/db";/);
  }
});

test("没有写语句的操作即使带 single_transaction 也不加事务（读操作不变）", () => {
  const read = deleteOperation();
  read.statements = [read.statements[0]];
  read.parameter_bindings = read.parameter_bindings.filter((binding) => binding.statement_order === 0);
  read.response_derived_mappings = [];
  const { source } = emitDelete(read);
  assert.ok(source === null || !/withTransaction|Rollback/.test(source));
});

// ---------------- 运行：驱动桩 ----------------

test("成功路径（1 行课程）：begin -> 全部语句在同一连接 -> commit -> release；不走连接池 execute；insertId 取自同一连接", async () => {
  const { source } = emitCreate(conditionalCreate());
  const { route, state, cleanup } = await load(source);
  try {
    const response = await route.POST(createRequest([row(0)]));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { code: 0, msg: "", data: 4242 });
    assert.deepEqual(withoutSql(state.events), ["getConnection", "begin", "execute", "execute", "execute", "commit", "release"]);
    assert.equal(state.calls.some((call) => call.pool), false);
    // 第 2、3 条语句（课程、班级）的外键参数是第 1 条在同一连接上返回的 insertId
    assert.equal(state.calls[1].args[0], 4242);
    assert.equal(state.calls[2].args[0], 4242);
  } finally {
    cleanup();
  }
});

test("成功路径（2 行课程）：条件语句 #3 在事务内、同连接取 insertId，#1 不执行", async () => {
  const { source } = emitCreate(conditionalCreate());
  const { route, state, cleanup } = await load(source);
  try {
    const response = await route.POST(createRequest([row(0), row(1)]));
    assert.equal(response.status, 200);
    assert.deepEqual(withoutSql(state.events), ["getConnection", "begin", "execute", "execute", "execute", "commit", "release"]);
    // 语句按 order 执行：#0 学生、#2 班级、#3（2 行课程的一条多行 INSERT）；#1（1 行课程）不执行
    assert.match(state.calls[1].sql, /INSERT INTO grade/);
    const course = state.calls[2];
    assert.match(course.sql, /INSERT INTO course .*\),\s*\(/s);
    assert.equal(course.args[0], 4242, "条件语句的外键是同一连接上主 INSERT 的 insertId");
    assert.equal(state.calls.filter((call) => /INSERT INTO course/.test(call.sql)).length, 1);
  } finally {
    cleanup();
  }
});

test("驱动桩：第 N 条语句抛错 -> 500，rollback 被调用、commit 未调用、release 在 rollback 之后", async () => {
  const { source } = emitCreate(conditionalCreate());
  for (const failAt of [1, 2, 3]) {
    const { route, state, cleanup } = await load(source, { failAt });
    try {
      const response = await route.POST(createRequest([row(0)]));
      assert.equal(response.status, 500, `failAt=${failAt}`);
      assert.deepEqual(await response.json(), { error: "internal error" });
      const events = withoutSql(state.events);
      assert.equal(events.includes("commit"), false, `failAt=${failAt}`);
      assert.equal(events.filter((e) => e === "rollback").length, 1, `failAt=${failAt}`);
      assert.equal(events.filter((e) => e === "release").length, 1, `failAt=${failAt}`);
      assert.ok(events.indexOf("rollback") < events.indexOf("release"), `failAt=${failAt}`);
      assert.equal(events.filter((e) => e === "execute").length, failAt, "失败之后不再执行后续语句");
      assert.equal(events.at(-1), "release");
    } finally {
      cleanup();
    }
  }
});

test("501 守卫（写前读未命中）：事务内、任何写入前返回，先 rollback 再 release，commit 未调用", async () => {
  const { source } = emitDelete(deleteOperation());
  const { route, state, cleanup } = await load(source, { respond: () => [[]] });
  try {
    const response = await route.DELETE(deleteRequest());
    assert.equal(response.status, 501);
    assert.equal((await response.json()).error, "absence response not observed");
    assert.deepEqual(withoutSql(state.events), ["getConnection", "begin", "execute", "rollback", "release"]);
    assert.equal(state.calls.length, 1);
    assert.match(state.calls[0].sql, /^SELECT/);
  } finally {
    cleanup();
  }
});

test("写前读命中后第 2 条写失败：已执行的第 1 条写随事务回滚（rollback 在 release 前，无 commit）", async () => {
  const { source } = emitDelete(deleteOperation());
  const { route, state, cleanup } = await load(source, { failAt: 3 });
  try {
    const response = await route.DELETE(deleteRequest());
    assert.equal(response.status, 500);
    assert.deepEqual(withoutSql(state.events), ["getConnection", "begin", "execute", "execute", "execute", "rollback", "release"]);
  } finally {
    cleanup();
  }
});

test("写前读命中且全部成功：commit 一次，响应是 Spec 观察到的成功标志", async () => {
  const { source } = emitDelete(deleteOperation());
  const { route, state, cleanup } = await load(source);
  try {
    const response = await route.DELETE(deleteRequest());
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { code: 0, msg: "", data: true });
    assert.deepEqual(withoutSql(state.events), ["getConnection", "begin", "execute", "execute", "execute", "commit", "release"]);
  } finally {
    cleanup();
  }
});

test("commit 失败：尝试 rollback，响应 500，连接 release（在 rollback 之后）", async () => {
  const { source } = emitCreate(conditionalCreate());
  const { route, state, cleanup } = await load(source, { failCommit: true });
  try {
    const response = await route.POST(createRequest([row(0)]));
    assert.equal(response.status, 500);
    const events = withoutSql(state.events);
    assert.deepEqual(events.slice(-3), ["commit", "rollback", "release"]);
  } finally {
    cleanup();
  }
});

test("rollback 本身失败：连接 destroy 而不是放回连接池，原错误照常 500", async () => {
  const { source } = emitCreate(conditionalCreate());
  const { route, state, cleanup } = await load(source, { failAt: 2, failRollback: true });
  try {
    const response = await route.POST(createRequest([row(0)]));
    assert.equal(response.status, 500);
    const events = withoutSql(state.events);
    assert.equal(events.includes("release"), false);
    assert.deepEqual(events.slice(-2), ["rollback", "destroy"]);
  } finally {
    cleanup();
  }
});

test("beginTransaction 失败：没有语句被执行，连接 release，500", async () => {
  const { source } = emitCreate(conditionalCreate());
  const { route, state, cleanup } = await load(source, { failBegin: true });
  try {
    const response = await route.POST(createRequest([row(0)]));
    assert.equal(response.status, 500);
    assert.deepEqual(withoutSql(state.events), ["getConnection", "begin", "release"]);
  } finally {
    cleanup();
  }
});

test("请求校验失败（400/未观察数组长度 501）发生在取连接之前：不 getConnection", async () => {
  const { source } = emitCreate(conditionalCreate());
  const { route, state, cleanup } = await load(source);
  try {
    const bad = await route.POST(createRequest([row(0), row(1), row(2)]));
    assert.equal(bad.status, 501);
    const missing = await route.POST(new Request("http://t/api/c", { method: "POST", headers: HEADERS, body: "{}" }));
    assert.equal(missing.status, 400);
    assert.deepEqual(state.events, []);
  } finally {
    cleanup();
  }
});

test("autocommit_each_statement 路由：仍走连接池逐条执行，不取连接、不 begin/commit", async () => {
  const { source } = emitCreate(conditionalCreate({ mode: "autocommit_each_statement", evidence_level: "DERIVED" }));
  const { route, state, cleanup } = await load(source);
  try {
    const response = await route.POST(createRequest([row(0)]));
    assert.equal(response.status, 200);
    assert.deepEqual(withoutSql(state.events), ["pool.execute", "pool.execute", "pool.execute"]);
  } finally {
    cleanup();
  }
});
