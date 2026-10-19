/**
 * 单对象读形态（GET …/get?id=…，data 为单个对象）的生成与执行测试。
 * 夹具是按 demo03 Spec 的形状构造的最小操作；执行用 Node 的类型剥离直接加载生成的
 * Route Handler，并用内存假 db 记录每次 SQL 调用 —— 不连任何数据库。
 */

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

import { emitRouteFile } from "../src/adapters/nextjs-mysql/emit-route.mjs";

const OP_ID = "get-student";
const SQL =
  "SELECT id, name, birthday, create_time FROM t_student WHERE id = :query_id AND deleted = 0 AND tenant_id = :header_tenant_id";

function operation(overrides = {}) {
  return {
    operation_id: OP_ID,
    completeness: { binding_complete: true },
    statements: [{ order: 0, parameterized_sql: SQL }],
    parameter_bindings: [
      { source: "query", source_path: "id", placeholder: "query_id" },
      { source: "header", source_path: "tenant-id", placeholder: "header_tenant_id" },
    ],
    response_mappings: [
      { statement_order: 0, source_column: "id", target_json_path: "data.id", transform: "identity", evidence_level: "DERIVED" },
      { statement_order: 0, source_column: "name", target_json_path: "data.name", transform: "identity", evidence_level: "DERIVED" },
      {
        statement_order: 0,
        source_column: "birthday",
        target_json_path: "data.birthday",
        transform: "mysql_datetime_to_epoch_ms",
        transform_args: { utc_offset_minutes: 480, second_precision: "seconds_as_observed_in_responses" },
        evidence_level: "DERIVED",
      },
      { statement_order: 0, source_column: "create_time", target_json_path: "data.createTime", transform: "mysql_datetime_to_epoch_ms", transform_args: { utc_offset_minutes: 480 }, evidence_level: "DERIVED" },
    ],
    response_envelope: {
      data_path: null,
      evidence_level: "NOT_PROVEN",
      payload_path: "data",
      payload_kind: "object",
      payload_evidence_level: "DERIVED",
      constants: { code: 0, msg: "" },
    },
    result_assembly: { root_statement_order: 0, root_target_json_path: "data", root_kind: "object", evidence_level: "DERIVED" },
    pagination: { total_source: null },
    ...overrides,
  };
}

const API = { operation_id: OP_ID, method: "GET", path_template: "/api/student/get", request: { parameters: [{ source: "query", name: "id" }] } };

function emit(op = operation()) {
  return emitRouteFile({ method: "GET", operations: [op], apiById: new Map([[OP_ID, API]]) });
}

/** 把生成的路由加载为真实模块，db 换成记录调用的内存假实现。 */
async function loadRoute(source, rows) {
  const dir = mkdtempSync(join(tmpdir(), "object-read-"));
  const calls = [];
  writeFileSync(
    join(dir, "db.ts"),
    `export type BindValue = string | number | boolean | null;
export const calls: { sql: string; args: BindValue[] }[] = ${JSON.stringify(calls)};
export let rows: Record<string, unknown>[] = ${JSON.stringify(rows)};
export async function runQuery(sql: string, args: BindValue[]) { calls.push({ sql, args }); return rows; }
export async function runWrite() { throw new Error("write must not be called"); }
`,
  );
  writeFileSync(join(dir, "route.ts"), source.replace('"@/lib/db"', '"./db.ts"'));
  const route = await import(pathToFileURL(join(dir, "route.ts")).href);
  const db = await import(pathToFileURL(join(dir, "db.ts")).href);
  return { route, db, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const ROW = { id: 62, name: "alice", birthday: "2020-01-02 03:04:05", create_time: "2026-10-18 20:00:00", creator: "x" };

test("单对象读：生成 data 对象；SQL 参数来自 query 与 header，响应只含映射字段", async () => {
  const { source, refused } = emit();
  assert.deepEqual(refused, []);
  assert.match(source, /data: \{/);
  assert.ok(source.includes('.replace(/\\.\\d+$/, "").replace(" ", "T") + "Z").getTime() - 480 * 60000)'), "birthday 含截断与偏移");
  assert.match(source, /"createTime": \(rows0\[0\]\["create_time"\] == null/);
  assert.ok(!/\.map\(\(row\)/.test(source), "对象形态不得生成数组映射");
  const { route, db, cleanup } = await loadRoute(source, [ROW]);
  try {
    const response = await route.GET(new Request("http://t/api/student/get?id=62", { headers: { "tenant-id": "1" } }));
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.deepEqual(Object.keys(body.data).sort(), ["birthday", "createTime", "id", "name"]);
    assert.equal(body.code, 0);
    assert.equal(body.data.id, 62);
    assert.equal(body.data.name, "alice");
    // mysql_datetime_to_epoch_ms：Spec 给 utc_offset_minutes=480 → 墙上时间 03:04:05 即 UTC 前一日 19:04:05。
    assert.equal(body.data.birthday, Date.UTC(2020, 0, 1, 19, 4, 5));
    assert.equal(body.data.createTime, Date.UTC(2026, 9, 18, 12, 0, 0));
    assert.equal(db.calls.length, 1);
    assert.deepEqual(db.calls[0].args, ["62", "1"]);
    assert.match(db.calls[0].sql, /WHERE id = \? AND deleted = 0 AND tenant_id = \?/);
  } finally {
    cleanup();
  }
});

test("单对象读：datetime 为 null 时映射为 null，不抛错", async () => {
  const { route, cleanup } = await loadRoute(emit().source, [{ ...ROW, birthday: null }]);
  try {
    const response = await route.GET(new Request("http://t/api/student/get?id=1", { headers: { "tenant-id": "1" } }));
    assert.equal((await response.json()).data.birthday, null);
  } finally {
    cleanup();
  }
});

test("单对象读：缺失行返回 501 + NOT_PROVEN，不编造业务响应体", async () => {
  const { source } = emit();
  const { route, cleanup } = await loadRoute(source, []);
  try {
    const response = await route.GET(new Request("http://t/api/student/get?id=999", { headers: { "tenant-id": "1" } }));
    assert.equal(response.status, 501);
    const body = await response.json();
    assert.equal(body.evidence_level, "NOT_PROVEN");
    assert.equal(body.error, "absence response not observed");
    assert.ok(!("code" in body) && !("data" in body), "不得出现信封常量或 data");
  } finally {
    cleanup();
  }
});

test("单对象读：缺 tenant-id 头在任何 SQL 之前返回 400；未观察的请求形态在 SQL 之前返回 501", async () => {
  const { route, db, cleanup } = await loadRoute(emit().source, [ROW]);
  try {
    const noHeader = await route.GET(new Request("http://t/api/student/get?id=62"));
    assert.equal(noHeader.status, 400);
    const extraParam = await route.GET(new Request("http://t/api/student/get?id=62&x=1", { headers: { "tenant-id": "1" } }));
    assert.equal(extraParam.status, 501);
    const noParam = await route.GET(new Request("http://t/api/student/get", { headers: { "tenant-id": "1" } }));
    assert.equal(noParam.status, 501);
    assert.equal(db.calls.length, 0, "被拒绝/不匹配的形态不得执行 SQL");
  } finally {
    cleanup();
  }
});

test("单对象读：证据不足或形态未实现时拒绝生成，不产出兜底", () => {
  const cases = {
    "payload 证据为 NOT_PROVEN": operation({ response_envelope: { ...operation().response_envelope, payload_evidence_level: "NOT_PROVEN" } }),
    "payload_path 不是 data": operation({ response_envelope: { ...operation().response_envelope, payload_path: "data.item" } }),
    "result_assembly 证据不足": operation({ result_assembly: { root_statement_order: 0, root_target_json_path: "data", root_kind: "object", evidence_level: "NOT_PROVEN" } }),
    "多条语句": operation({ statements: [{ order: 0, parameterized_sql: SQL }, { order: 1, parameterized_sql: "SELECT 1" }] }),
    "嵌套映射": operation({
      response_mappings: [{ statement_order: 0, source_column: "id", target_json_path: "data.a.b", transform: "identity" }],
    }),
    "无映射": operation({ response_mappings: [] }),
  };
  for (const [name, op] of Object.entries(cases)) {
    const { source, refused } = emit(op);
    assert.equal(source, null, `${name}：不应生成`);
    assert.equal(refused.length, 1, name);
    assert.match(refused[0].reasons.join(";"), /单对象读/, name);
  }
});

test("单对象读：second_precision=seconds_as_observed_in_responses 截断小数秒；缺该参数时不截断", async () => {
  const frac = { ...ROW, birthday: "2020-01-02 03:04:05.212", create_time: "2026-10-18 20:00:00.212" };
  const { route, cleanup } = await loadRoute(emit().source, [frac]);
  try {
    const body = await (await route.GET(new Request("http://t/api/student/get?id=1", { headers: { "tenant-id": "1" } }))).json();
    assert.equal(body.data.birthday, Date.UTC(2020, 0, 1, 19, 4, 5), "声明按秒：截断 .212");
    // create_time 的映射没有 second_precision → 保持小数秒，不擅自截断。
    assert.equal(body.data.createTime, Date.UTC(2026, 9, 18, 12, 0, 0) + 212);
  } finally {
    cleanup();
  }
});

test("A-CG-03：映射证据为 NOT_PROVEN 或缺失时整体拒绝，不悄悄少字段", () => {
  for (const level of ["NOT_PROVEN", undefined]) {
    const op = operation();
    op.response_mappings = op.response_mappings.map((m, i) => (i === 1 ? { ...m, evidence_level: level } : m));
    const { source, refused } = emit(op);
    assert.equal(source, null);
    assert.match(refused[0].reasons.join(";"), /证据等级/);
  }
});

test("A-CG-04：mysql_datetime_to_epoch_ms 缺 utc_offset_minutes 时拒绝，不回退进程时区", () => {
  const op = operation();
  op.response_mappings = op.response_mappings.map((m) => (m.source_column === "create_time" ? { ...m, transform_args: undefined } : m));
  const { source, refused } = emit(op);
  assert.equal(source, null);
  assert.match(refused[0].reasons.join(";"), /缺 utc_offset_minutes/);
  // list 形态同样拒绝
  const list = emitRouteFile({
    method: "GET",
    operations: [
      {
        operation_id: "l",
        completeness: { binding_complete: true },
        statements: [{ order: 0, parameterized_sql: "SELECT create_time FROM t" }],
        parameter_bindings: [],
        response_mappings: [{ statement_order: 0, source_column: "create_time", target_json_path: "data.list[].createTime", transform: "mysql_datetime_to_epoch_ms" }],
        response_envelope: { data_path: "data.list", constants: {} },
        result_assembly: { root_statement_order: 0 },
        pagination: { total_source: null },
      },
    ],
    apiById: new Map([["l", { method: "GET", path_template: "/api/l", request: { parameters: [] } }]]),
  });
  assert.equal(list.source, null);
});

/** list / data 数组形态：带偏移的 datetime 映射，在不同进程时区下结果必须相同（子进程里设 TZ）。 */
function listOperation(dataPath, targetPrefix, transformArgs) {
  return {
    operation_id: "l",
    completeness: { binding_complete: true },
    statements: [{ order: 0, parameterized_sql: "SELECT create_time FROM t" }],
    parameter_bindings: [],
    response_mappings: [
      { statement_order: 0, source_column: "create_time", target_json_path: `${targetPrefix}.createTime`, transform: "mysql_datetime_to_epoch_ms", transform_args: transformArgs },
    ],
    response_envelope: { data_path: dataPath, constants: {} },
    result_assembly: { root_statement_order: 0 },
    pagination: { total_source: null },
  };
}

test("A-CG-01：data.list 与 data 数组映射的 utc_offset 与时区无关（TZ=UTC 与 Asia/Shanghai 相同）", () => {
  const expected = Date.UTC(2023, 10, 14, 22, 13, 20); // 2023-11-15 06:13:20 @ +480
  for (const [dataPath, prefix, pick] of [
    ["data.list", "data.list[]", (body) => body.data.list[0].createTime],
    ["data", "data[]", (body) => body.data[0].createTime],
  ]) {
    const { source, refused } = emitRouteFile({
      method: "GET",
      operations: [listOperation(dataPath, prefix, { utc_offset_minutes: 480 })],
      apiById: new Map([["l", { method: "GET", path_template: "/api/l", request: { parameters: [] } }]]),
    });
    assert.deepEqual(refused, []);
    assert.match(source, /- 480 \* 60000/);
    for (const tz of ["UTC", "Asia/Shanghai"]) {
      const dir = mkdtempSync(join(tmpdir(), "list-tz-"));
      try {
        writeFileSync(join(dir, "db.ts"), `export type BindValue = string | number | boolean | null;
export async function runQuery() { return [{ create_time: "2023-11-15 06:13:20" }]; }
export async function runWrite() { throw new Error("no"); }
`);
        writeFileSync(join(dir, "route.ts"), source.replace('"@/lib/db"', '"./db.ts"'));
        const script = `const r = await import(${JSON.stringify(pathToFileURL(join(dir, "route.ts")).href)});
const res = await r.GET(new Request("http://t/api/l"));
console.log(JSON.stringify(await res.json()));`;
        const out = execFileSync(process.execPath, ["--input-type=module", "-e", script], { env: { ...process.env, TZ: tz }, encoding: "utf8" });
        assert.equal(pick(JSON.parse(out)), expected, `${dataPath} @ TZ=${tz}`);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }
  }
});
