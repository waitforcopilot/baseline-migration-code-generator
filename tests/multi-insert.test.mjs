/**
 * last_insert_id_of_statement：同一操作内多条 INSERT，后续 INSERT 引用主 INSERT 的 insertId。
 * 生成的 Route Handler 用 Node 类型剥离直接加载，db 换成内存假实现（首条写返回 insertId 4242，其余返回 1）。
 */

import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

import { bodyRef, emitRouteFile, refusalReasons } from "../src/adapters/nextjs-mysql/emit-route.mjs";
import { CREATE_API, SESSION, lastInsertBinding, multiInsertOperation, singleInsertOperation } from "./fixtures/multi-insert-ops.mjs";

const emit = (operation) => emitRouteFile({ method: "POST", operations: [operation], apiById: new Map([["create", CREATE_API]]), session: SESSION });

async function load(source) {
  const dir = mkdtempSync(join(tmpdir(), "multi-insert-"));
  writeFileSync(
    join(dir, "db.ts"),
    `export type BindValue = string | number | boolean | null;
export const calls: { kind: string; sql: string; args: BindValue[] }[] = [];
export async function runQuery(sql: string, args: BindValue[]) { calls.push({ kind: "query", sql, args }); return []; }
export async function runWrite(sql: string, args: BindValue[]) { calls.push({ kind: "write", sql, args }); return { insertId: calls.length === 1 ? 4242 : 1, affectedRows: 1 }; }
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

const HEADERS = { "tenant-id": "1", "x-session-user-id": "142", "content-type": "application/json" };
const BODY = { name: "stu-a", birthday: "1696122951237", courses: [{ name: "crs-a", score: "90" }], grade: { name: "cls-a" } };
const post = (body) => new Request("http://t/api/c", { method: "POST", headers: HEADERS, body: JSON.stringify(body) });

test("多 INSERT：先主后子，占位符被主 INSERT 的 insertId 替换，响应 data = insertId", async () => {
  const { source, refused } = emit(multiInsertOperation());
  assert.deepEqual(refused, []);
  assert.ok(source.indexOf("write0 = await runWrite") < source.indexOf("write1 = await runWrite"));
  assert.ok(source.indexOf("write1 = await runWrite") < source.indexOf("write2 = await runWrite"));
  assert.match(source, /\[write0\.insertId, \(bodyAt\(body, \["courses",0,"name"\]\)/);
  assert.match(source, /data: write0\.insertId,/);
  assert.doesNotMatch(source, /last_insert_id_stu/, "占位符不得残留在生成的 SQL 里");
  const { route, db, cleanup } = await load(source);
  try {
    const response = await route.POST(post(BODY));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { code: 0, msg: "", data: 4242 });
    const writes = db.calls.filter((call) => call.kind === "write");
    assert.equal(writes.length, 3);
    assert.match(writes[0].sql, /^INSERT INTO stu /);
    assert.match(writes[1].sql, /^INSERT INTO course \(student_id/);
    assert.match(writes[2].sql, /^INSERT INTO grade \(student_id/);
    assert.equal(writes[1].args[0], 4242);
    assert.equal(writes[2].args[0], 4242);
    assert.deepEqual(writes[1].args.slice(1, 3), ["crs-a", "90"]);
    assert.equal(writes[2].args[1], "cls-a");
    assert.deepEqual(writes[0].args.slice(0, 2), ["stu-a", "2023-10-01 09:15:51.237"]);
  } finally {
    cleanup();
  }
});

test("嵌套 body 路径：缺字段/类型不符 -> 400 且不执行任何 SQL", async () => {
  const { source } = emit(multiInsertOperation());
  const { route, db, cleanup } = await load(source);
  try {
    for (const bad of [{ ...BODY, courses: [] }, { ...BODY, courses: "x" }, { ...BODY, grade: null }, { ...BODY, grade: { name: { a: 1 } } }]) {
      const response = await route.POST(post(bad));
      assert.equal(response.status, 400);
    }
    assert.equal(db.calls.length, 0);
  } finally {
    cleanup();
  }
});

test("bodyRef：单段路径保持 body[\"x\"]，嵌套路径拆成段", () => {
  const uses = { nested: false };
  assert.equal(bodyRef("name", uses), 'body["name"]');
  assert.equal(uses.nested, false);
  assert.equal(bodyRef("a[0].b", uses), 'bodyAt(body, ["a",0,"b"])');
  assert.equal(uses.nested, true);
});

test("from_statement_order 非法 -> 拒绝（不存在 / 指向非 INSERT / 不早于使用方 / 缺失）", () => {
  const withFrom = (mutate) => {
    const operation = multiInsertOperation();
    mutate(operation);
    return operation;
  };
  const setFrom = (value) => (operation) => {
    for (const entry of operation.parameter_bindings) if (entry.transform === "last_insert_id_of_statement") entry.from_statement_order = value;
  };
  const cases = [
    [setFrom(9), /不存在/],
    [setFrom(1), /不早于使用它的语句/],
    [setFrom(undefined), /缺 from_statement_order/],
    [
      (operation) => {
        setFrom(0)(operation);
        operation.statements[0].parameterized_sql = "UPDATE stu SET name = :body_name WHERE id = 1";
      },
      /不是 INSERT/,
    ],
    [
      (operation) => {
        operation.parameter_bindings.find((entry) => entry.transform === "last_insert_id_of_statement" && entry.statement_order === 2).from_statement_order = 1;
      },
      /多个主 INSERT 候选/,
    ],
  ];
  for (const [mutate, pattern] of cases) {
    const operation = withFrom(mutate);
    const reasons = refusalReasons(operation, CREATE_API, { sessionUserHeader: "x-session-user-id" });
    assert.ok(reasons.some((reason) => pattern.test(reason)), `${pattern} 未命中：${JSON.stringify(reasons)}`);
    const result = emit(operation);
    assert.equal(result.source, null, "被拒绝的操作不得生成代码");
    assert.equal(result.refused[0].operation_id, "create");
  }
});

test("占位符没有绑定 -> 拒绝，不编造", () => {
  const operation = multiInsertOperation();
  operation.parameter_bindings = operation.parameter_bindings.filter((entry) => entry.transform !== "last_insert_id_of_statement");
  const result = emit(operation);
  assert.equal(result.source, null);
  assert.match(result.refused[0].reasons.join(";"), /last_insert_id_stu/);
});

test("使用方语句不是 INSERT、绑定缺 statement_order -> 拒绝", () => {
  const operation = multiInsertOperation();
  operation.statements[1].parameterized_sql = "UPDATE course SET student_id = :last_insert_id_stu WHERE id = 1";
  assert.ok(refusalReasons(operation, CREATE_API, { sessionUserHeader: "x" }).some((reason) => /不存在或不是 INSERT/.test(reason)));
  const noOrder = multiInsertOperation();
  noOrder.parameter_bindings.push(lastInsertBinding({ statement_order: undefined }));
  assert.ok(refusalReasons(noOrder, CREATE_API, { sessionUserHeader: "x" }).some((reason) => /缺 statement_order/.test(reason)));
});

test("单 INSERT 操作的生成物与引入 last_insert_id 前逐字节相同（黄金文件）", () => {
  const { source, refused } = emit(singleInsertOperation());
  assert.deepEqual(refused, []);
  assert.equal(source, readFileSync(new URL("./fixtures/golden/single-insert-route.ts", import.meta.url), "utf8"));
});
