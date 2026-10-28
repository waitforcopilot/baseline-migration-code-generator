/**
 * P1-2：iso8601_to_mysql_datetime、server_now、session 来源与写路由的行为测试。
 * 夹具是按 demo01 Run-112 Spec 形状构造的最小操作；生成的 Route Handler 用 Node 类型剥离直接加载，
 * db 与 clock 换成内存假实现（记录每次 SQL、固定时钟），不连任何数据库。
 */

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

import { loadArchitecture } from "../src/architecture.mjs";
import { emitRouteFile, refusalReasons } from "../src/adapters/nextjs-mysql/emit-route.mjs";
import { refusalOwnerStage } from "../src/generate-run.mjs";

const SESSION = { user_id: { source: "request_header", header: "x-session-user-id" } };
const SERVER_NOW_ARGS = { tolerance_ms: 2000, db_wall_clock_utc_offset_minutes: 480, utc_offset_evidence_level: "DERIVED" };
const COMMON = { evidence_level: "DERIVED" };

function binding(extra) {
  return { statement_order: 0, ...extra };
}

function createOperation() {
  return {
    operation_id: "create",
    completeness: { binding_complete: true },
    statements: [
      {
        order: 0,
        role: "write",
        parameterized_sql:
          "INSERT INTO t (name, birthday, create_time, update_time, creator, updater, tenant_id) VALUES (:body_name, :body_birthday, :server_now, :server_now, :session_user_id, :session_user_id, :header_tenant_id)",
      },
    ],
    parameter_bindings: [
      binding({ source: "body", source_path: "name", placeholder: "body_name" }),
      binding({ source: "body", source_path: "birthday", placeholder: "body_birthday", transform: "epoch_ms_to_mysql_datetime", transform_args: { utc_offset_minutes: 480 } }),
      binding({ source: "header", source_path: "tenant-id", placeholder: "header_tenant_id", value: "1" }),
      binding({ source: "server", source_path: "statement_time", placeholder: "server_now", transform: "server_now", transform_args: { ...SERVER_NOW_ARGS } }),
      binding({ source: "session", source_path: "data.user.id", placeholder: "session_user_id", value: null }),
      binding({ source: "session", source_path: "data.user.id", placeholder: "session_user_id", value: null }),
    ],
    response_derived_mappings: [{ target_json_path: "data", source: "insert_generated_key", statement_order: 0, evidence_level: "OBSERVED" }],
    response_envelope: { data_path: null, payload_path: "data", payload_kind: "scalar", constants: { code: 0, msg: "" } },
    result_assembly: { root_statement_order: null },
    transaction: { mode: "autocommit_each_statement", evidence_level: "DERIVED" },
    pagination: { total_source: null },
  };
}

function updateOperation(verb = "UPDATE") {
  const sql =
    verb === "UPDATE"
      ? "UPDATE t SET name = :body_name, update_time = :server_now, updater = :session_user_id WHERE id = :body_id AND deleted = 0 AND tenant_id = :header_tenant_id"
      : "UPDATE t SET update_time = :server_now, updater = :session_user_id, deleted = 1 WHERE id = :query_id AND deleted = 0 AND tenant_id = :header_tenant_id";
  const idBinding =
    verb === "UPDATE"
      ? { source: "body", source_path: "id", placeholder: "body_id" }
      : { source: "query", source_path: "id", placeholder: "query_id" };
  const selectSql =
    verb === "UPDATE"
      ? "SELECT id FROM t WHERE id = :body_id AND deleted = 0 AND tenant_id = :header_tenant_id"
      : "SELECT id FROM t WHERE id = :query_id AND deleted = 0 AND tenant_id = :header_tenant_id";
  const bindings = (order) => [
    ...(order === 1 && verb === "UPDATE" ? [binding({ statement_order: 1, source: "body", source_path: "name", placeholder: "body_name" })] : []),
    binding({ statement_order: order, ...idBinding }),
    binding({ statement_order: order, source: "header", source_path: "tenant-id", placeholder: "header_tenant_id", value: "1" }),
    ...(order === 1
      ? [
          binding({ statement_order: 1, source: "server", source_path: "statement_time", placeholder: "server_now", transform: "server_now", transform_args: { ...SERVER_NOW_ARGS } }),
          binding({ statement_order: 1, source: "session", source_path: "data.user.id", placeholder: "session_user_id", value: null }),
        ]
      : []),
  ];
  return {
    operation_id: verb === "UPDATE" ? "update" : "delete",
    completeness: { binding_complete: true },
    statements: [
      { order: 0, role: "read_before_write_role_unknown", parameterized_sql: selectSql },
      { order: 1, role: "write", parameterized_sql: sql },
    ],
    parameter_bindings: [...bindings(0), ...bindings(1)],
    response_derived_mappings: [{ target_json_path: "data", source: "success_flag_constant", value: true, sample_count: 1, evidence_level: "OBSERVED" }],
    response_envelope: { data_path: null, payload_path: "data", payload_kind: "scalar", constants: { code: 0, msg: "" } },
    result_assembly: { root_statement_order: null },
    transaction: { mode: "autocommit_each_statement", evidence_level: "DERIVED" },
    pagination: { total_source: null },
  };
}

function rangePageOperation() {
  const where = "deleted = 0 AND (create_time BETWEEN :query_createTime AND :query_createTime) AND tenant_id = :header_tenant_id";
  const common = (order) => [
    binding({ statement_order: order, source: "query", source_path: "createTime", placeholder: "query_createTime", value: "2026-10-19 00:00:00", transform: "iso8601_to_mysql_datetime", transform_args: { naive_wall_clock: true } }),
    binding({ statement_order: order, source: "query", source_path: "createTime", placeholder: "query_createTime", value: "2026-10-19 23:59:59", transform: "iso8601_to_mysql_datetime", transform_args: { naive_wall_clock: true } }),
    binding({ statement_order: order, source: "header", source_path: "tenant-id", placeholder: "header_tenant_id", value: "1" }),
  ];
  return {
    operation_id: "range",
    completeness: { binding_complete: true },
    statements: [
      { order: 0, role: "response_source", parameterized_sql: `SELECT COUNT(*) AS total FROM t WHERE ${where}` },
      { order: 1, role: "response_source", parameterized_sql: `SELECT id FROM t WHERE ${where} ORDER BY id DESC LIMIT :query_pageSize OFFSET :query_pageNo_offset` },
    ],
    parameter_bindings: [
      ...common(0),
      ...common(1),
      binding({ statement_order: 1, source: "query", source_path: "pageNo", placeholder: "query_pageNo_offset", transform: "page_offset", transform_args: { page_base: 1 } }),
      binding({ statement_order: 1, source: "query", source_path: "pageSize", placeholder: "query_pageSize", value: "20" }),
    ],
    pagination: { page_base: 1, page_base_evidence_level: "DERIVED", page_base_basis: "测试", total_source: { statement_order: 0 } },
    response_mappings: [{ statement_order: 1, source_column: "id", target_json_path: "data.list[].id", transform: "identity", evidence_level: "DERIVED" }],
    response_envelope: { data_path: "data.list", constants: { code: 0 } },
    result_assembly: { root_statement_order: 1 },
  };
}

const API = {
  create: { operation_id: "create", method: "POST", path_template: "/api/c", request: { parameters: [] } },
  update: { operation_id: "update", method: "PUT", path_template: "/api/u", request: { parameters: [] } },
  delete: { operation_id: "delete", method: "DELETE", path_template: "/api/d", request: { parameters: [{ source: "query", name: "id" }] } },
  range: {
    operation_id: "range",
    method: "GET",
    path_template: "/api/r",
    request: { parameters: ["pageNo", "pageSize", "createTime"].map((name) => ({ source: "query", name })) },
  },
};

function emit(operation, method, { session = SESSION } = {}) {
  return emitRouteFile({ method, operations: [operation], apiById: new Map([[operation.operation_id, API[operation.operation_id]]]), session });
}

/** 加载生成的路由；db 按调用顺序返回 rowsets，clock 固定在 nowIso。 */
async function load(source, { rowsets = [], nowIso = "2026-10-19T09:29:19.042Z" } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "write-routes-"));
  writeFileSync(
    join(dir, "db.ts"),
    `export type BindValue = string | number | boolean | null;
export const calls: { kind: string; sql: string; args: BindValue[] }[] = [];
const rowsets: Record<string, unknown>[][] = ${JSON.stringify(rowsets)};
let next = 0;
export async function runQuery(sql: string, args: BindValue[]) { calls.push({ kind: "query", sql, args }); return rowsets[next++] ?? []; }
export async function runWrite(sql: string, args: BindValue[]) { calls.push({ kind: "write", sql, args }); return { insertId: 77, affectedRows: 1 }; }
`,
  );
  writeFileSync(join(dir, "clock.ts"), `export function now(): Date { return new Date(${JSON.stringify(nowIso)}); }\n`);
  writeFileSync(join(dir, "route.ts"), source.replace('"@/lib/db"', '"./db.ts"').replace('"@/lib/clock"', '"./clock.ts"'));
  return {
    route: await import(pathToFileURL(join(dir, "route.ts")).href),
    db: await import(pathToFileURL(join(dir, "db.ts")).href),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

const HEADERS = { "tenant-id": "1", "x-session-user-id": "142", "content-type": "application/json" };
const json = (body) => JSON.stringify(body);

// ---------------- iso8601_to_mysql_datetime ----------------

test("iso8601_to_mysql_datetime：同名两个 createTime 按出现顺序绑定为起止，两条语句各自绑定", async () => {
  const { source, refused } = emit(rangePageOperation(), "GET");
  assert.deepEqual(refused, []);
  const { route, db, cleanup } = await load(source, { rowsets: [[{ total: 1 }], [{ id: 5 }]] });
  try {
    // 参数顺序交错（pageSize 在两个 createTime 之间）：createTime 仍按各自出现顺序取。
    const response = await route.GET(
      new Request("http://t/api/r?createTime=2026-10-19%2000%3A00%3A00&pageSize=20&createTime=2026-10-19%2023%3A59%3A59&pageNo=1", { headers: HEADERS }),
    );
    assert.equal(response.status, 200);
    assert.deepEqual(db.calls[0].args, ["2026-10-19 00:00:00", "2026-10-19 23:59:59", "1"]);
    assert.deepEqual(db.calls[1].args, ["2026-10-19 00:00:00", "2026-10-19 23:59:59", "1", 20, 0]);
    assert.match(db.calls[0].sql, /BETWEEN \? AND \?/);
    assert.deepEqual((await response.json()).data, { total: 1, list: [{ id: 5 }] });
  } finally {
    cleanup();
  }
});

test("iso8601_to_mysql_datetime：非法格式 400、个数不对 501，都在任何 SQL 之前", async () => {
  const { source } = emit(rangePageOperation(), "GET");
  const { route, db, cleanup } = await load(source, { rowsets: [[{ total: 0 }], []] });
  try {
    const ok = "2026-10-19%2000%3A00%3A00";
    for (const bad of [
      "2026-10-19", // 仅日期
      "2026-10-19T00%3A00%3A00", // ISO T 分隔
      "2026-10-19%2000%3A00%3A00Z", // 带时区
      "2026-02-30%2000%3A00%3A00", // 日历上不存在
      "2026-10-19%2024%3A00%3A00",
      "2026-10-19%2000%3A00%3A00%20", // 尾部空白
      "",
    ]) {
      const response = await route.GET(new Request(`http://t/api/r?pageNo=1&pageSize=20&createTime=${ok}&createTime=${bad}`, { headers: HEADERS }));
      assert.equal(response.status, 400, bad);
    }
    const one = await route.GET(new Request(`http://t/api/r?pageNo=1&pageSize=20&createTime=${ok}`, { headers: HEADERS }));
    assert.equal(one.status, 501);
    assert.match((await one.json()).reason, /exactly 2 values/);
    const three = await route.GET(new Request(`http://t/api/r?pageNo=1&pageSize=20&createTime=${ok}&createTime=${ok}&createTime=${ok}`, { headers: HEADERS }));
    assert.equal(three.status, 501);
    assert.equal(db.calls.length, 0, "非法或个数不对不得执行 SQL");
  } finally {
    cleanup();
  }
});

test("iso8601_to_mysql_datetime：带时区形态（非 naive_wall_clock）拒绝生成，原因含未实现", () => {
  const operation = rangePageOperation();
  for (const b of operation.parameter_bindings) if (b.transform === "iso8601_to_mysql_datetime") b.transform_args = { utc_offset_minutes: 480 };
  const reasons = refusalReasons(operation, API.range, {});
  assert.ok(reasons.some((reason) => /未实现.*iso8601_to_mysql_datetime/.test(reason)));
});

// ---------------- server_now ----------------

test("server_now：同一请求内所有占位符用同一时刻，按 DB 墙钟偏移格式化，毫秒尾随 0 去掉", async () => {
  const { source } = emit(createOperation(), "POST");
  assert.ok(!/INSERT[^\n]*(NOW\(\)|CURRENT_TIMESTAMP)/i.test(source), "不得在 SQL 里偷换成 NOW()");
  for (const [nowIso, expected] of [
    ["2026-10-19T09:29:19.042Z", "2026-10-19 17:29:19.042"],
    ["2026-10-19T09:29:19.610Z", "2026-10-19 17:29:19.61"],
    ["2026-10-19T09:29:19.000Z", "2026-10-19 17:29:19"],
    ["2026-10-19T17:00:00.000Z", "2026-10-20 01:00:00"], // 跨日
  ]) {
    const { route, db, cleanup } = await load(source, { nowIso });
    try {
      const response = await route.POST(
        new Request("http://t/api/c", { method: "POST", headers: HEADERS, body: json({ name: "n", birthday: "1696152531610" }) }),
      );
      assert.equal(response.status, 200);
      const args = db.calls[0].args;
      assert.equal(args[2], expected);
      assert.equal(args[3], expected, "两个 server_now 占位符同一时刻");
    } finally {
      cleanup();
    }
  }
});

test("server_now：缺 db_wall_clock_utc_offset_minutes 或偏移 NOT_PROVEN 时拒绝，不假设时区", () => {
  const missing = createOperation();
  delete missing.parameter_bindings.find((b) => b.transform === "server_now").transform_args.db_wall_clock_utc_offset_minutes;
  assert.ok(refusalReasons(missing, API.create, { sessionUserHeader: "x" }).some((reason) => /server_now 缺 db_wall_clock_utc_offset_minutes/.test(reason)));
  const notProven = createOperation();
  notProven.parameter_bindings.find((b) => b.transform === "server_now").transform_args.utc_offset_evidence_level = "NOT_PROVEN";
  assert.ok(refusalReasons(notProven, API.create, { sessionUserHeader: "x" }).some((reason) => /NOT_PROVEN/.test(reason)));
});

// ---------------- session 来源 ----------------

test("session：架构未声明会话来源 → 拒绝，原因不是“未实现”，责任归架构输入", () => {
  const reasons = refusalReasons(createOperation(), API.create, {});
  assert.ok(reasons.some((reason) => /架构未声明会话来源/.test(reason)));
  assert.ok(!reasons.some((reason) => /未实现/.test(reason)));
  assert.match(refusalOwnerStage(reasons), /项目组架构输入/);
  const { source, refused } = emit(createOperation(), "POST", { session: null });
  assert.equal(source, null);
  assert.equal(refused.length, 1);
});

test("session：声明请求头后读取该头；缺失/空/全空白/多值在 SQL 之前 400；creator/updater 取头值", async () => {
  const { source, refused } = emit(createOperation(), "POST");
  assert.deepEqual(refused, []);
  const { route, db, cleanup } = await load(source);
  try {
    const body = json({ name: "n", birthday: 1696152531610 });
    for (const value of [undefined, "", "   ", "1,2", "142,"]) {
      const headers = { "tenant-id": "1", "content-type": "application/json" };
      if (value !== undefined) headers["x-session-user-id"] = value;
      const response = await route.POST(new Request("http://t/api/c", { method: "POST", headers, body }));
      assert.equal(response.status, 400, JSON.stringify(value));
      assert.equal((await response.json()).header, "x-session-user-id");
    }
    assert.equal(db.calls.length, 0);
    const ok = await route.POST(new Request("http://t/api/c", { method: "POST", headers: HEADERS, body }));
    assert.equal(ok.status, 200);
    const args = db.calls[0].args;
    assert.equal(args[4], "142");
    assert.equal(args[5], "142");
  } finally {
    cleanup();
  }
});

test("架构输入：session 声明被校验，目前只支持 request_header", () => {
  const dir = mkdtempSync(join(tmpdir(), "arch-session-"));
  try {
    const base = {
      $schema: "baseline/code-generator/architecture/v1",
      decided_by: "t",
      backend: { language: "typescript", framework: "next", api_style: "route-handlers" },
      database: { engine: "mysql", driver: "mysql2" },
    };
    const write = (extra) => {
      const path = join(dir, "a.json");
      writeFileSync(path, JSON.stringify({ ...base, ...extra }));
      return path;
    };
    assert.equal(loadArchitecture(write({})).session, null);
    assert.deepEqual(loadArchitecture(write({ session: SESSION })).session, SESSION);
    assert.throws(() => loadArchitecture(write({ session: { user_id: { source: "cookie", header: "x" } } })), /request_header/);
    assert.throws(() => loadArchitecture(write({ session: { user_id: { source: "request_header", header: "bad header" } } })), /HTTP 头名/);
    assert.throws(() => loadArchitecture(write({ session: { user_id: { source: "request_header" } } })), /session.user_id.header/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------- 写路由行为 ----------------

test("create：INSERT 参数顺序正确，响应 data 是 insertId，birthday 与请求一致（含毫秒）", async () => {
  const { source } = emit(createOperation(), "POST");
  const { route, db, cleanup } = await load(source);
  try {
    const response = await route.POST(
      new Request("http://t/api/c", { method: "POST", headers: HEADERS, body: json({ name: "own", birthday: "1696152531610" }) }),
    );
    assert.deepEqual(await response.json(), { code: 0, msg: "", data: 77 });
    assert.equal(db.calls.length, 1);
    assert.equal(db.calls[0].kind, "write");
    assert.deepEqual(db.calls[0].args, ["own", "2023-10-01 17:28:51.61", "2026-10-19 17:29:19.042", "2026-10-19 17:29:19.042", "142", "142", "1"]);
  } finally {
    cleanup();
  }
});

test("create：缺 body 字段或 birthday 不是毫秒时间戳 → 400，不执行 SQL，不写 NULL", async () => {
  const { source } = emit(createOperation(), "POST");
  const { route, db, cleanup } = await load(source);
  try {
    for (const body of [{ name: "n" }, { birthday: 1 }, { name: "n", birthday: "abc" }, { name: "n", birthday: "" }, { name: "n", birthday: null }, { name: "n", birthday: {} }]) {
      const response = await route.POST(new Request("http://t/api/c", { method: "POST", headers: HEADERS, body: json(body) }));
      assert.equal(response.status, 400, json(body));
    }
    assert.equal(db.calls.length, 0);
  } finally {
    cleanup();
  }
});

for (const [verb, method, label] of [["UPDATE", "PUT", "update"], ["DELETE", "DELETE", "delete"]]) {
  test(`${label}：写前读取无行 → 501 NOT_PROVEN 且 0 次写；有行 → 写一次并返回 data:true`, async () => {
    const operation = updateOperation(verb);
    const { source, refused } = emit(operation, method);
    assert.deepEqual(refused, []);
    const request = () =>
      verb === "UPDATE"
        ? new Request("http://t/api/u", { method, headers: HEADERS, body: json({ id: 3474, name: "x" }) })
        : new Request("http://t/api/d?id=3474", { method, headers: HEADERS });
    const absent = await load(source, { rowsets: [[]] });
    try {
      const response = await absent.route[method](request());
      assert.equal(response.status, 501);
      const body = await response.json();
      assert.equal(body.evidence_level, "NOT_PROVEN");
      assert.ok(!("data" in body) && !("code" in body));
      assert.equal(absent.db.calls.filter((call) => call.kind === "write").length, 0, "无行时不得执行写语句");
    } finally {
      absent.cleanup();
    }
    const present = await load(source, { rowsets: [[{ id: 3474 }]] });
    try {
      const response = await present.route[method](request());
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { code: 0, msg: "", data: true });
      const writes = present.db.calls.filter((call) => call.kind === "write");
      assert.equal(writes.length, 1);
      assert.ok(writes[0].args.includes("2026-10-19 17:29:19.042"));
      assert.ok(writes[0].args.includes("142"));
      assert.equal(present.db.calls[0].kind, "query", "先读后写");
    } finally {
      present.cleanup();
    }
  });

  test(`${label}：缺会话头或缺租户头 → 400 且 0 次 SQL`, async () => {
    const { source } = emit(updateOperation(verb), method);
    const { route, db, cleanup } = await load(source, { rowsets: [[{ id: 1 }]] });
    try {
      for (const headers of [{ "tenant-id": "1" }, { "x-session-user-id": "142" }]) {
        const request =
          verb === "UPDATE"
            ? new Request("http://t/api/u", { method, headers: { ...headers, "content-type": "application/json" }, body: json({ id: 1, name: "x" }) })
            : new Request("http://t/api/d?id=1", { method, headers });
        assert.equal((await route[method](request)).status, 400);
      }
      assert.equal(db.calls.length, 0);
    } finally {
      cleanup();
    }
  });
}

test("写操作里角色未知的读语句（非 read_before_write_role_unknown）拒绝生成，不猜测用途", () => {
  const operation = updateOperation("UPDATE");
  operation.statements[0].role = "response_source";
  assert.ok(refusalReasons(operation, API.update, { sessionUserHeader: "x" }).some((reason) => /角色 response_source.*未实现/.test(reason)));
});

test("责任分类：未声明架构 / 生成器未实现 / Spec 缺口各归各处，并存时都写", () => {
  assert.match(refusalOwnerStage(["架构未声明会话来源（session.user_id）"]), /^项目组架构输入/);
  assert.match(refusalOwnerStage(["请求侧 transform 未实现：x"]), /^code-generator/);
  const mixed = refusalOwnerStage(["架构未声明会话来源", "请求侧 transform 未实现：x"]);
  assert.ok(mixed.includes("code-generator") && mixed.includes("项目组架构输入"));
});

// ---------------- 与 demo01 Run-112 Spec 的集成（Spec 包不在仓库内，缺失则跳过）----------------

const DEMO01_112 = "/Users/waitforpro/source/baseline/output/collector-runs/_downstream-trial5/demo01-112-fw";
test("集成：demo01 Run-112 Spec 声明会话来源时 create/update/delete/时间范围 page 生成并带 G5 缺口；未声明时写操作被拒", { skip: existsSync(DEMO01_112) ? false : "缺少 Run-112 Spec 包" }, async () => {
  const { generate } = await import("../src/generate-run.mjs");
  const dir = mkdtempSync(join(tmpdir(), "p12-"));
  try {
    const arch = (session) => {
      const path = join(dir, `arch-${session ? "s" : "n"}.json`);
      writeFileSync(
        path,
        JSON.stringify({
          $schema: "baseline/code-generator/architecture/v1",
          decided_by: "test",
          backend: { language: "typescript", framework: "next", api_style: "route-handlers" },
          database: { engine: "mysql", driver: "mysql2" },
          ...(session ? { session: SESSION } : {}),
        }),
      );
      return loadArchitecture(path);
    };
    const withSession = generate({ specRoot: DEMO01_112, architecture: arch(true), outDir: join(dir, "s") });
    const ids = withSession.implementationMap.implemented.map((entry) => entry.operation_id);
    for (const fragment of ["create-shape", "update-shape", "delete-shape-4c127b562644", "page-shape-16de061f61a0"]) {
      assert.ok(ids.some((id) => id.includes(fragment)), `${fragment} 应已生成`);
    }
    const gapIds = withSession.writer.gaps.map((gap) => gap.id);
    for (const prefix of ["G5-session-source-", "G5-write-route-", "G5-repeated-query-"]) {
      assert.ok(gapIds.some((id) => id.startsWith(prefix)), `应有 ${prefix}*`);
    }
    assert.ok(withSession.writer.gaps.filter((gap) => gap.id.startsWith("G5-session-source-")).every((gap) => gap.blocking === false));
    // A-P12-02/04：写路由缺口按操作实际是否有写前读取区分措辞，并披露列精度舍入；同名多值缺口措辞准确
    const writeGap = (fragment) => withSession.writer.gaps.find((gap) => gap.id.startsWith("G5-write-route-") && gap.id.includes(fragment));
    const createGap = writeGap("create-shape");
    assert.ok(createGap && !createGap.why.includes("写前读取（角色未证明）无行时返回 501"), "create 没有写前读取");
    assert.match(createGap.why, /没有写前读取/);
    for (const fragment of ["update-shape", "delete-shape-4c127b562644"]) assert.match(writeGap(fragment).why, /写前读取（角色未证明）无行时返回 501/);
    assert.match(createGap.why, /按列精度舍入，落库时间可能比数据库时钟晚至多约 1 秒/);
    assert.ok(!/未校验长度/.test(createGap.why), "Run-112 的 DDL 给出了 varchar 长度，不应披露为未校验");
    const repeatedGap = withSession.writer.gaps.find((gap) => gap.id.startsWith("G5-repeated-query-"));
    assert.match(repeatedGap.impact, /格式非法.*400.*起止对调时按请求顺序查询/);
    assert.ok(!/起止颠倒会被 400|起止颠倒\）会被 400/.test(repeatedGap.impact));
    const without = generate({ specRoot: DEMO01_112, architecture: arch(false), outDir: join(dir, "n") });
    const refusedIds = without.implementationMap.refused.map((entry) => entry.operation_id);
    for (const fragment of ["create-shape", "update-shape", "delete-shape-4c127b562644"]) {
      const entry = without.implementationMap.refused.find((item) => item.operation_id.includes(fragment));
      assert.ok(entry, `${fragment} 无会话声明时应被拒`);
      assert.match(entry.reasons.join(";"), /架构未声明会话来源/);
    }
    assert.ok(!refusedIds.some((id) => id.includes("page-shape-16de061f61a0")), "时间范围 page 不依赖会话，仍应生成");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------- 审计 A-P12-01/03/05 回归 ----------------

import { bodyFieldPlan, placeholderColumns } from "../src/adapters/nextjs-mysql/emit-route.mjs";
import { orderCasesForVerification, verifyAgainstDatabase } from "../src/validation/verify.mjs";

const SCHEMA = new Map([
  ["t.name", { data_type: "varchar(100)", not_null: true }],
  ["t.birthday", { data_type: "datetime", not_null: true }],
  ["t.creator", { data_type: "varchar(64)", not_null: false }],
]);

function emitCreate(columnSchema = SCHEMA) {
  return emitRouteFile({
    method: "POST",
    operations: [createOperation()],
    apiById: new Map([["create", API.create]]),
    session: SESSION,
    columnSchema,
  });
}

async function postCreate(route, body) {
  return route.POST(new Request("http://t/api/c", { method: "POST", headers: HEADERS, body: typeof body === "string" ? body : json(body) }));
}

test("A-P12-01：body 时间戳必须是 DATETIME 范围内的有限安全整数；其它一律 400 且 0 次 SQL；边界值与负数合法", async () => {
  const { source } = emitCreate();
  const { route, db, cleanup } = await load(source);
  try {
    const min = Date.UTC(1000, 0, 1) - 480 * 60000;
    const max = Date.UTC(9999, 11, 31, 23, 59, 59, 499) - 480 * 60000;
    const bad = [
      '{"name":"n","birthday":1e20}',
      '{"name":"n","birthday":1696152531610.61}',
      '{"name":"n","birthday":"1696152531610.61"}',
      '{"name":"n","birthday":"NaN"}',
      '{"name":"n","birthday":"99999999999999999999"}',
      '{"name":"n","birthday":9007199254740993}', // 超出安全整数
      `{"name":"n","birthday":${min - 1}}`, // 墙钟早于 1000-01-01
      `{"name":"n","birthday":${max + 1}}`, // 墙钟晚于可表示上界
      '{"name":"n","birthday":-1e300}',
      '{"name":"n","birthday":true}',
      '{"name":"n","birthday":[1]}',
    ];
    for (const body of bad) assert.equal((await postCreate(route, body)).status, 400, body);
    assert.equal(db.calls.length, 0, "非法时间不得进入 SQL");
    for (const [birthday, expected] of [
      [-1, "1970-01-01 07:59:59.999"],
      [min, "1000-01-01 00:00:00"],
      [max, "9999-12-31 23:59:59.499"],
      ["1696152531610", "2023-10-01 17:28:51.61"],
    ]) {
      const response = await postCreate(route, { name: "n", birthday });
      assert.equal(response.status, 200, String(birthday));
      assert.equal(db.calls.at(-1).args[1], expected);
    }
  } finally {
    cleanup();
  }
});

test("A-P12-01：body 字段必须是标量；有列长度时超长字符串 400（按码点计）；取不到列长度时不校验", async () => {
  const withSchema = await load(emitCreate().source);
  try {
    for (const name of [["x"], { a: 1 }, null, "x".repeat(101)]) {
      assert.equal((await postCreate(withSchema.route, { name, birthday: 1 })).status, 400, JSON.stringify(name).slice(0, 30));
    }
    assert.equal(withSchema.db.calls.length, 0);
    // 100 个码点（每个 JS 长度 2 的 emoji）合法，101 个非法
    assert.equal((await postCreate(withSchema.route, { name: "😀".repeat(100), birthday: 1 })).status, 200);
    assert.equal((await postCreate(withSchema.route, { name: "😀".repeat(101), birthday: 1 })).status, 400);
    assert.equal(withSchema.db.calls.length, 1);
  } finally {
    withSchema.cleanup();
  }
  const noSchema = await load(emitCreate(new Map()).source);
  try {
    // 没有列声明：不校验长度（缺口里披露），但标量检查仍在
    assert.equal((await postCreate(noSchema.route, { name: "x".repeat(500), birthday: 1 })).status, 200);
    assert.equal((await postCreate(noSchema.route, { name: ["x"], birthday: 1 })).status, 400);
    assert.equal(noSchema.db.calls.length, 1);
  } finally {
    noSchema.cleanup();
  }
});

test("A-P12-01：SQL 占位符到列的解析与 lengthUnchecked 判定", () => {
  const columns = placeholderColumns("INSERT INTO t (name, sex) VALUES (:body_name, 1)");
  assert.deepEqual(columns.get("body_name"), { table: "t", column: "name" });
  const update = placeholderColumns("UPDATE t SET name = :body_name, update_time = :server_now WHERE id = :body_id");
  assert.deepEqual(update.get("body_name"), { table: "t", column: "name" });
  assert.ok(!update.has("body_id"), "WHERE 里的占位符不是写入目标");
  const operation = createOperation();
  const known = bodyFieldPlan(operation, SCHEMA);
  assert.equal(known.get("name").length, 100);
  assert.equal(known.get("name").lengthUnchecked, false);
  assert.equal(known.get("name").nullable, false);
  const unknown = bodyFieldPlan(operation, new Map());
  assert.equal(unknown.get("name").lengthUnchecked, true);
  assert.equal(bodyFieldPlan(updateOperation("UPDATE"), SCHEMA).get("id").lengthUnchecked, false, "只出现在 WHERE 里的字段不入库");
});

test("A-P12-05：会话头只允许可见 ASCII；UTF-8 NBSP（latin1 视角的 Â\\u00a0）、纯 NBSP、非 ASCII、内部空格都 400 且 0 次 SQL", async () => {
  const { source } = emitCreate();
  const { route, db, cleanup } = await load(source);
  try {
    const utf8Nbsp = Buffer.from("\u00a0", "utf8").toString("latin1"); // 线上字节 C2 A0
    for (const value of [utf8Nbsp, "\u00a0", "\u00e9", "1 2", "14\u00a02", "1" + utf8Nbsp, "\u0085"]) {
      const response = await route.POST(
        new Request("http://t/api/c", { method: "POST", headers: { "tenant-id": "1", "x-session-user-id": value, "content-type": "application/json" }, body: json({ name: "n", birthday: 1 }) }),
      );
      assert.equal(response.status, 400, JSON.stringify(value));
    }
    assert.equal(db.calls.length, 0);
    const ok = await route.POST(new Request("http://t/api/c", { method: "POST", headers: HEADERS, body: json({ name: "n", birthday: 1 }) }));
    assert.equal(ok.status, 200);
  } finally {
    cleanup();
  }
});

test("A-P12-05：非整数观察值的租户头同样按 Unicode 空白判空（NBSP/FEFF/零宽）", async () => {
  const operation = rangePageOperation();
  for (const b of operation.parameter_bindings) if (b.source === "header") b.value = "abc";
  const { source } = emit(operation, "GET");
  // 线上只能到达 ≤U+00FF 的值；其余 Unicode 空白（U+2007/U+FEFF/零宽）由生成的字符类覆盖，这里断言字符类在源码里
  assert.ok(source.includes("\\u2007\\ufeff\\u200b-\\u200d\\u2060"));
  const { route, db, cleanup } = await load(source, { rowsets: [[{ total: 0 }], []] });
  try {
    const q = "pageNo=1&pageSize=20&createTime=2026-10-19%2000%3A00%3A00&createTime=2026-10-19%2023%3A59%3A59";
    for (const blank of ["\u00a0"]) {
      const response = await route.GET(new Request(`http://t/api/r?${q}`, { headers: { "tenant-id": blank } }));
      assert.equal(response.status, 400, JSON.stringify(blank));
    }
    assert.equal(db.calls.length, 0);
    assert.equal((await route.GET(new Request(`http://t/api/r?${q}`, { headers: { "tenant-id": "x" } }))).status, 200);
  } finally {
    cleanup();
  }
});

test("A-P12-03：验收用例按 只读→create→update→delete 稳定排序", () => {
  const make = (id, method) => ({ case_id: id, input: { method } });
  const ordered = orderCasesForVerification([
    make("del", "DELETE"),
    make("get-1", "GET"),
    make("put", "PUT"),
    make("post", "POST"),
    make("get-2", "GET"),
    make("del-2", "DELETE"),
  ]).map((testCase) => testCase.case_id);
  assert.deepEqual(ordered, ["get-1", "get-2", "post", "put", "del", "del-2"]);
});

test("A-P12-03：verifyAgainstDatabase 实际按重排后的顺序执行，delete 在先的输入不再拖累 get/update 的 verdict", async () => {
  const dir = mkdtempSync(join(tmpdir(), "verify-order-"));
  try {
    writeFileSync(join(dir, "package.json"), json({ name: "fake", scripts: { start: "node server.mjs" } }));
    // 假服务：与生成路由同一策略 —— 行被软删后，读/改返回 501（写前读取无行）。
    writeFileSync(
      join(dir, "server.mjs"),
      `import http from "node:http";
let deleted = false;
const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
http.createServer((req, res) => {
  const send = (status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  if (req.url === "/") return send(200, {});
  if (req.method === "DELETE") { deleted = true; return send(200, { code: 0, data: true }); }
  if (deleted && (req.method === "GET" || req.method === "PUT")) return send(501, { error: "absence response not observed" });
  send(200, { code: 0, data: true });
}).listen(port);
`,
    );
    const make = (id, method) => ({ case_id: id, kind: "api_operation", expected: { kind: "unproven", status: 200 }, input: { method, url: `http://x/${id}`, headers: [], body: method === "PUT" || method === "POST" ? {} : null } });
    const results = await verifyAgainstDatabase({
      projectDir: dir,
      port: 39771,
      env: {},
      cases: [make("delete-row", "DELETE"), make("get-row", "GET"), make("put-row", "PUT"), make("post-row", "POST")],
      allowWriteCases: true,
      packageManager: "npm",
    });
    assert.equal(results.server.started, true);
    assert.deepEqual(results.requests.map((request) => request.case_id), ["get-row", "post-row", "put-row", "delete-row"]);
    assert.ok(results.requests.every((request) => request.verdict === "passed"), JSON.stringify(results.requests.map((r) => [r.case_id, r.status, r.verdict])));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("写用例钩子：create 占用的唯一键在 update 前由钩子清掉，create/update 验收用例可同时通过；无钩子时 update 501", async () => {
  const dir = mkdtempSync(join(tmpdir(), "verify-hook-"));
  try {
    writeFileSync(join(dir, "package.json"), json({ name: "fake", scripts: { start: "node server.mjs" } }));
    // 假服务：POST 占住唯一键；键被占时 PUT 返回 501（重名）；GET /state?free=1 模拟“库状态”清理。
    writeFileSync(
      join(dir, "server.mjs"),
      `import http from "node:http";
let taken = false;
const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
http.createServer((req, res) => {
  const send = (status, body) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(body)); };
  if (req.url === "/") return send(200, {});
  if (req.url === "/free") { taken = false; return send(200, {}); }
  if (req.method === "POST") { taken = true; return send(200, { code: 0, data: true }); }
  if (req.method === "PUT") return taken ? send(501, { error: "duplicate" }) : send(200, { code: 0, data: true });
  send(200, { code: 0, data: true });
}).listen(port);
`,
    );
    const make = (id, method) => ({ case_id: id, kind: "api_operation", expected: { kind: "unproven", status: 200 }, input: { method, url: `http://x/${id}`, headers: [], body: {} } });
    const common = { projectDir: dir, env: {}, cases: [make("post-row", "POST"), make("put-row", "PUT")], allowWriteCases: true, packageManager: "npm" };
    const without = await verifyAgainstDatabase({ ...common, port: 39781 });
    assert.deepEqual(without.requests.map((request) => request.verdict), ["passed", "failed"]);
    const phases = [];
    const withHook = await verifyAgainstDatabase({
      ...common,
      port: 39782,
      beforeWriteCase: async (testCase) => phases.push(`before:${testCase.case_id}`),
      afterWriteCase: async (testCase) => {
        phases.push(`after:${testCase.case_id}`);
        await fetch("http://127.0.0.1:39782/free");
      },
    });
    assert.deepEqual(withHook.requests.map((request) => request.verdict), ["passed", "passed"], JSON.stringify(withHook.requests.map((r) => [r.case_id, r.status])));
    assert.deepEqual(phases, ["before:post-row", "after:post-row", "before:put-row", "after:put-row"]);
    // 钩子失败 → 该用例记失败，不吞
    const failing = await verifyAgainstDatabase({ ...common, port: 39783, afterWriteCase: async () => { throw new Error("boom"); } });
    assert.ok(failing.requests.every((request) => request.verdict === "failed" && request.problems.some((problem) => problem.includes("boom"))));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test("负向形状检查：HEAD/GET/OPTIONS 探测不带请求体；路由不存在（404）按“被拒绝”如实判通过，200 判失败", async () => {
  const dir = mkdtempSync(join(tmpdir(), "verify-head-"));
  try {
    writeFileSync(join(dir, "package.json"), json({ name: "fake", scripts: { start: "node server.mjs" } }));
    writeFileSync(
      join(dir, "server.mjs"),
      `import http from "node:http";
const port = Number(process.argv[process.argv.indexOf("--port") + 1]);
http.createServer((req, res) => {
  // /open 对 HEAD 返回 200（被拒绝的形态不该成功），其它一律 404
  res.writeHead(req.url.startsWith("/open") ? 200 : 404, { "content-type": "application/json" });
  res.end(req.method === "HEAD" ? undefined : JSON.stringify({ error: "not found" }));
}).listen(port);
`,
    );
    const results = await verifyAgainstDatabase({
      projectDir: dir,
      port: 39774,
      env: {},
      cases: [],
      refusedShapes: [
        { label: "refused:head", path: "/", query: "", method: "HEAD" },
        { label: "refused:options", path: "/x", query: "", method: "OPTIONS" },
        { label: "refused:get", path: "/x", query: "a=1", method: "GET" },
        { label: "refused:open-head", path: "/open", query: "", method: "HEAD" },
      ],
      packageManager: "npm",
    });
    const byLabel = Object.fromEntries(results.refused_shape_checks.map((check) => [check.label, check]));
    for (const label of ["refused:head", "refused:options", "refused:get"]) assert.equal(byLabel[label].verdict, "passed", JSON.stringify(byLabel[label]));
    assert.equal(byLabel["refused:head"].status, 404);
    assert.equal(byLabel["refused:open-head"].verdict, "failed", "HEAD 返回 200 不是“被拒绝”，不放宽判据");
    assert.ok(!byLabel["refused:head"].error);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

// ---------------- boolean_to_bit ----------------

function bitCreateOperation() {
  return {
    operation_id: "create",
    completeness: { binding_complete: true },
    statements: [{ order: 0, role: "write", parameterized_sql: "INSERT INTO t (name, visible) VALUES (:body_name, :body_visible)" }],
    parameter_bindings: [
      binding({ source: "body", source_path: "name", placeholder: "body_name" }),
      binding({ source: "body", source_path: "visible", placeholder: "body_visible", transform: "boolean_to_bit", transform_args: {} }),
    ],
    response_derived_mappings: [{ target_json_path: "data", source: "insert_generated_key", statement_order: 0, evidence_level: "OBSERVED" }],
    response_envelope: { data_path: null, payload_path: "data", payload_kind: "scalar", constants: { code: 0, msg: "" } },
    result_assembly: { root_statement_order: null },
    transaction: { mode: "autocommit_each_statement", evidence_level: "DERIVED" },
    pagination: { total_source: null },
  };
}

test("boolean_to_bit：生成源码含布尔校验与 ? 1 : 0，且被支持（不拒绝）", () => {
  const { source, refused } = emit(bitCreateOperation(), "POST");
  assert.deepEqual(refused, []);
  assert.match(source, /typeof \(body\["visible"\] as BindValue\) !== "boolean"/);
  assert.match(source, /reason: "expected a boolean"/);
  assert.match(source, /\(body\["visible"\] as BindValue\) \? 1 : 0/);
});

test("boolean_to_bit：true→1、false→0；字符串/数字/null 400，缺失 missing body field，均 0 次写", async () => {
  const { source } = emit(bitCreateOperation(), "POST");
  const { route, db, cleanup } = await load(source);
  const post = (body) => route.POST(new Request("http://t/api/c", { method: "POST", headers: HEADERS, body: json(body) }));
  try {
    assert.equal((await post({ name: "a", visible: true })).status, 200);
    assert.deepEqual(db.calls[0].args, ["a", 1]);
    assert.equal((await post({ name: "b", visible: false })).status, 200);
    assert.deepEqual(db.calls[1].args, ["b", 0]);
    const before = db.calls.length;
    for (const bad of ["true", 1, 0, null, {}]) {
      const response = await post({ name: "c", visible: bad });
      assert.equal(response.status, 400, JSON.stringify(bad));
    }
    const wrong = await post({ name: "c", visible: "true" });
    assert.deepEqual(await wrong.json(), { error: "invalid body field", field: "visible", reason: "expected a boolean" });
    const missing = await post({ name: "c" });
    assert.equal(missing.status, 400);
    assert.equal((await missing.json()).error, "missing body field");
    assert.equal(db.calls.length, before, "非法请求不得执行 SQL");
  } finally {
    cleanup();
  }
});

test("boolean_to_bit：非 body 来源拒绝；没有该 transform 的夹具生成物不含布尔校验", () => {
  const op = bitCreateOperation();
  op.parameter_bindings[1].source = "query";
  assert.ok(refusalReasons(op, API.create, {}).some((reason) => /未实现.*boolean_to_bit/.test(reason)));
  const plain = emit(createOperation(), "POST").source;
  assert.ok(!/expected a boolean|\? 1 : 0/.test(plain));
});

test("未知请求侧 transform 仍被拒绝（回归）", () => {
  const op = bitCreateOperation();
  op.parameter_bindings[1].transform = "boolean_to_bit_typo";
  assert.ok(refusalReasons(op, API.create, {}).some((reason) => /请求侧 transform 未实现：boolean_to_bit_typo/.test(reason)));
  assert.equal(emit(op, "POST").source, null);
});
