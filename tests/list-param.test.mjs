/**
 * comma_list_to_in_list：批量删除（DELETE ?ids=a,b）的列表参数展开。
 * 夹具按 Run-112（trial12）Spec 的形状构造；生成的路由用 Node 类型剥离直接加载，db 与 clock 换成内存假实现。
 */

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

import { loadArchitecture } from "../src/architecture.mjs";
import { emitRouteFile, listElementType, refusalReasons } from "../src/adapters/nextjs-mysql/emit-route.mjs";

const SESSION = { user_id: { source: "request_header", header: "x-session-user-id" } };
const SCHEMA = new Map([["t.id", { data_type: "bigint", not_null: true }], ["t.name", { data_type: "varchar(10)", not_null: true }]]);

const listBinding = (order, extra = {}) => ({
  statement_order: order,
  source: "query",
  source_path: "ids",
  placeholder: "query_ids_list",
  kind: "list",
  separator: ",",
  observed_length: 2,
  observed_elements: ["3475", "3476"],
  transform: "comma_list_to_in_list",
  limits: ["list_length_observed_once", "list_length_not_generalized"],
  ...extra,
});

function operation(overrides = {}) {
  return {
    operation_id: "delete-list",
    completeness: { binding_complete: true },
    allowed_tables: ["t"],
    statements: [
      { order: 0, role: "read_before_write_role_unknown", parameterized_sql: "SELECT id FROM t WHERE id IN (:query_ids_list) AND deleted = 0 AND tenant_id = :header_tenant_id" },
      { order: 1, role: "write", parameterized_sql: "UPDATE t SET update_time = :server_now, updater = :session_user_id, deleted = 1 WHERE id IN (:query_ids_list) AND deleted = 0 AND tenant_id = :header_tenant_id" },
    ],
    parameter_bindings: [
      listBinding(0),
      { statement_order: 0, source: "header", source_path: "tenant-id", placeholder: "header_tenant_id", value: "1" },
      listBinding(1),
      { statement_order: 1, source: "header", source_path: "tenant-id", placeholder: "header_tenant_id", value: "1" },
      { statement_order: 1, source: "server", source_path: "statement_time", placeholder: "server_now", transform: "server_now", transform_args: { db_wall_clock_utc_offset_minutes: 480, utc_offset_evidence_level: "DERIVED" } },
      { statement_order: 1, source: "session", source_path: "data.user.id", placeholder: "session_user_id", value: null },
    ],
    response_derived_mappings: [{ target_json_path: "data", source: "success_flag_constant", value: true, sample_count: 1, evidence_level: "OBSERVED" }],
    response_envelope: { data_path: null, payload_path: "data", payload_kind: "scalar", constants: { code: 0, msg: "" } },
    result_assembly: { root_statement_order: null },
    pagination: { total_source: null },
    ...overrides,
  };
}
const API = { operation_id: "delete-list", method: "DELETE", path_template: "/api/delete-list", request: { parameters: [{ source: "query", name: "ids" }] } };

function emit(op = operation(), extra = {}) {
  return emitRouteFile({ method: "DELETE", operations: [op], apiById: new Map([["delete-list", API]]), session: SESSION, columnSchema: SCHEMA, ...extra });
}

async function load(source, { rowsets = [] } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "list-param-"));
  writeFileSync(
    join(dir, "db.ts"),
    `export type BindValue = string | number | boolean | null;
export const calls: { kind: string; sql: string; args: BindValue[] }[] = [];
const rowsets: Record<string, unknown>[][] = ${JSON.stringify(rowsets)};
let next = 0;
export async function runQuery(sql: string, args: BindValue[]) { calls.push({ kind: "query", sql, args }); return rowsets[next++] ?? []; }
export async function runWrite(sql: string, args: BindValue[]) { calls.push({ kind: "write", sql, args }); return { insertId: 0, affectedRows: 1 }; }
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

const HEADERS = { "tenant-id": "1", "x-session-user-id": "9001" };
const del = (route, query, headers = HEADERS) => route.DELETE(new Request(`http://t/api/delete-list?${query}`, { method: "DELETE", headers }));

test("规范元素通过：顺序保持、去首尾空白、占位符个数由请求决定，SELECT 与 UPDATE 各一次", async () => {
  const { source, refused } = emit();
  assert.deepEqual(refused, []);
  assert.ok(!/NOW\(\)/i.test(source.replace(/now\(\)\.getTime/g, "")), "server_now 不换成 SQL NOW()");
  for (const [query, expected] of [
    ["ids=3475,3476", ["3475", "3476"]],
    ["ids=3476%2C3475", ["3476", "3475"]], // 顺序保持
    ["ids=%203475%20,%203476%20", ["3475", "3476"]], // 逐元素 trim
    ["ids=7", ["7"]],
    ["ids=1,2,3", ["1", "2", "3"]],
    ["ids=-5,0", ["-5", "0"]],
  ]) {
    const { route, db, cleanup } = await load(source, { rowsets: [expected.map((id) => ({ id }))] });
    try {
      const response = await del(route, query);
      assert.equal(response.status, 200, query);
      assert.deepEqual(await response.json(), { code: 0, msg: "", data: true });
      assert.deepEqual(db.calls.map((call) => call.kind), ["query", "write"], query);
      const placeholders = expected.map(() => "?").join(", ");
      assert.ok(db.calls[0].sql.includes(`IN (${placeholders})`), db.calls[0].sql);
      assert.ok(db.calls[1].sql.includes(`IN (${placeholders})`));
      assert.deepEqual(db.calls[0].args, [...expected, "1"]);
      assert.deepEqual(db.calls[1].args, ["2026-10-19 17:29:19.042", "9001", ...expected, "1"]);
    } finally {
      cleanup();
    }
  }
});

test("非法列表：空/空白/空元素/非规范整数/重复/超安全整数/多值参数/超上限 → 400 且 0 次 SQL", async () => {
  const { source } = emit();
  const { route, db, cleanup } = await load(source, { rowsets: [[{ id: 1 }]] });
  try {
    const hundredOne = Array.from({ length: 101 }, (_, i) => i + 1).join(",");
    for (const query of [
      "ids=", "ids=%20%20", "ids=1,,2", "ids=1,", "ids=,1", "ids=abc", "ids=1,abc", "ids=01", "ids=1.5", "ids=%2B1", "ids=-0",
      "ids=1,1", "ids=2,3,2", "ids=9007199254740993", "ids=1&ids=2", `ids=${hundredOne}`,
    ]) {
      const response = await del(route, query);
      assert.equal(response.status, 400, query);
      const body = await response.json();
      assert.equal(body.error, "invalid list parameter");
      assert.equal(body.parameter, "ids");
      assert.ok(body.reason.length > 0);
    }
    assert.equal(db.calls.length, 0, "非法列表不得执行 SQL");
    // 原因要对：空元素与非规范整数是两类
    assert.match((await (await del(route, "ids=1,,2")).json()).reason, /empty element/);
    assert.match((await (await del(route, "ids=")).json()).reason, /list is empty/);
    assert.match((await (await del(route, "ids=1,1")).json()).reason, /duplicate/);
    assert.match((await (await del(route, "ids=abc")).json()).reason, /canonical integers/);
    // 缺参数：请求形状与已观察形状（ids）不一致 → 形状守卫 501，同样 0 次 SQL
    assert.equal((await del(route, "")).status, 501);
    assert.equal(db.calls.length, 0);
    // 恰好 100 个合法
    const ok = Array.from({ length: 100 }, (_, i) => i + 1);
    const accepted = await load(source, { rowsets: [ok.map((id) => ({ id }))] });
    try {
      assert.equal((await del(accepted.route, `ids=${ok.join(",")}`)).status, 200);
    } finally {
      accepted.cleanup();
    }
  } finally {
    cleanup();
  }
});

test("上限可由架构 list_limits.max_elements 覆盖", async () => {
  const { source } = emit(operation(), { listMaxElements: 3 });
  const { route, db, cleanup } = await load(source, { rowsets: [[{ id: 1 }, { id: 2 }, { id: 3 }]] });
  try {
    assert.equal((await del(route, "ids=1,2,3,4")).status, 400);
    assert.equal(db.calls.length, 0);
    assert.equal((await del(route, "ids=1,2,3")).status, 200);
  } finally {
    cleanup();
  }
});

test("写前读取行数必须等于元素数：0 行或部分存在 → 501 NOT_PROVEN 且 0 次写", async () => {
  const { source } = emit();
  for (const rows of [[], [{ id: 3475 }]]) {
    const { route, db, cleanup } = await load(source, { rowsets: [rows] });
    try {
      const response = await del(route, "ids=3475,3476");
      assert.equal(response.status, 501);
      const body = await response.json();
      assert.equal(body.error, "absence response not observed");
      assert.equal(body.evidence_level, "NOT_PROVEN");
      assert.ok(!("data" in body) && !("code" in body));
      assert.equal(db.calls.filter((call) => call.kind === "write").length, 0, "不做部分写");
      assert.equal(db.calls.length, 1, "只有写前读取");
    } finally {
      cleanup();
    }
  }
});

test("会话头 / 租户头缺失 → 400 且 0 次 SQL（沿用已有头守卫）", async () => {
  const { source } = emit();
  const { route, db, cleanup } = await load(source, { rowsets: [[{ id: 1 }]] });
  try {
    assert.equal((await del(route, "ids=1", { "tenant-id": "1" })).status, 400);
    assert.equal((await del(route, "ids=1", { "x-session-user-id": "9001" })).status, 400);
    assert.equal(db.calls.length, 0);
  } finally {
    cleanup();
  }
});

test("拒绝：元素类型不是整数 / 非 query 来源 / 同一语句里列表占位符出现多次 / 没有列声明且观察元素不是规范整数", () => {
  const reasons = (op, schema = SCHEMA) => refusalReasons(op, API, { sessionUserHeader: "x", columnSchema: schema });
  assert.deepEqual(reasons(operation()), []);
  const varcharSchema = new Map([["t.id", { data_type: "varchar(20)", not_null: true }]]);
  assert.ok(reasons(operation(), varcharSchema).some((reason) => /元素类型/.test(reason) && /未实现/.test(reason)));
  const body = operation();
  body.parameter_bindings = body.parameter_bindings.map((binding) => (binding.kind === "list" ? { ...binding, source: "body" } : binding));
  assert.ok(reasons(body).some((reason) => /只支持 query/.test(reason)));
  const twice = operation();
  twice.statements[0].parameterized_sql += " AND id IN (:query_ids_list)";
  assert.ok(reasons(twice).some((reason) => /出现了 2 次/.test(reason)));
  // 没有列声明：观察元素全是规范整数才按整数处理
  assert.equal(listElementType(operation(), listBinding(0), new Map()), "integer");
  assert.equal(listElementType(operation(), listBinding(0, { observed_elements: ["a", "b"] }), new Map()), null);
  assert.equal(emit(operation(), { columnSchema: varcharSchema }).source, null);
});

test("架构 list_limits.max_elements 校验", () => {
  const dir = mkdtempSync(join(tmpdir(), "arch-list-"));
  try {
    const write = (extra) => {
      const path = join(dir, "a.json");
      writeFileSync(path, JSON.stringify({
        $schema: "baseline/code-generator/architecture/v1",
        decided_by: "t",
        backend: { language: "typescript", framework: "next", api_style: "route-handlers" },
        database: { engine: "mysql", driver: "mysql2" },
        ...extra,
      }));
      return path;
    };
    assert.equal(loadArchitecture(write({})).list_limits, null);
    assert.deepEqual(loadArchitecture(write({ list_limits: { max_elements: 7 } })).list_limits, { max_elements: 7 });
    assert.throws(() => loadArchitecture(write({ list_limits: { max_elements: 0 } })), /max_elements/);
    assert.throws(() => loadArchitecture(write({ list_limits: { max_elements: "5" } })), /max_elements/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const RUN112 = "/Users/waitforpro/source/baseline/output/collector-runs/_downstream-trial12/demo01-112-fw";
test("集成：trial12 Spec 的批量删除被实现，带 G5-list-param 缺口，写路由缺口说明批量语义", { skip: existsSync(RUN112) ? false : "缺少 trial12 Spec 包" }, async () => {
  const { generate } = await import("../src/generate-run.mjs");
  const dir = mkdtempSync(join(tmpdir(), "list-int-"));
  try {
    const archPath = join(dir, "arch.json");
    writeFileSync(archPath, JSON.stringify({
      $schema: "baseline/code-generator/architecture/v1",
      decided_by: "test",
      backend: { language: "typescript", framework: "next", api_style: "route-handlers" },
      database: { engine: "mysql", driver: "mysql2" },
      session: SESSION,
    }));
    const { writer, implementationMap } = generate({ specRoot: RUN112, architecture: loadArchitecture(archPath), outDir: join(dir, "out") });
    assert.ok(implementationMap.implemented.some((entry) => entry.operation_id.includes("delete-list")), "批量删除应已实现");
    const listGap = writer.gaps.find((gap) => gap.id.startsWith("G5-list-param-"));
    assert.ok(listGap && listGap.blocking === false);
    assert.match(listGap.why, /长度 2/);
    assert.match(listGap.why, /上限 100 是生成器的保守取值/);
    const writeGap = writer.gaps.find((gap) => gap.id.startsWith("G5-write-route-") && gap.id.includes("delete-list"));
    assert.match(writeGap.why, /部分存在时目标行为未观察，不做部分写/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
