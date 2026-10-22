/**
 * 语句适用条件（applies_when，observed_request_body_array_length）：
 * 路由只执行“无条件语句 + 长度匹配的语句”，全集之外的长度 501（NOT_PROVEN）；
 * 页面里下标 > 0 的行是可选行；没有 applies_when 时生成物与旧版相同。
 */

import assert from "node:assert/strict";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import test from "node:test";

import { emitRouteFile, refusalReasons, statementAppliesPlan } from "../src/adapters/nextjs-mysql/emit-route.mjs";
import { NESTED_BODY_HELPERS_OPTIONAL_SOURCE, NESTED_BODY_HELPERS_SOURCE, emitFunctionalPage } from "../src/adapters/nextjs-mysql/emit-functional-page.mjs";
import { CREATE_API, SESSION, multiInsertOperation } from "./fixtures/multi-insert-ops.mjs";
import { buildFixture } from "./fixtures/functional-nested-fixture.mjs";

const ALL = { demo: [1, 2] };
const applies = (lengths, path = "courses") => ({
  basis: "observed_request_body_array_length",
  evidence_level: "OBSERVED",
  conditions: [{ array_path: path, observed_lengths: lengths }],
  all_observed_lengths: { [path]: [1, 2] },
});

/** 学生 + 课程（1 行：语句 1；2 行：语句 3 一条多行 INSERT）+ 班级。 */
function conditionalOperation() {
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
    at({ source: "server", source_path: "statement_time", placeholder: "server_now", transform: "server_now", transform_args: { tolerance_ms: 2000, db_wall_clock_utc_offset_minutes: 480, utc_offset_evidence_level: "DERIVED" } }),
    at({ source: "session", source_path: "data.user.id", placeholder: "session_user_id", value: null }),
    at({ source: "server", source_path: "last_insert_id", placeholder: "last_insert_id_stu", transform: "last_insert_id_of_statement", table: "stu", evidence_level: "DERIVED", from_statement_order: 0 }),
  );
  return operation;
}

const emit = (operation) => emitRouteFile({ method: "POST", operations: [operation], apiById: new Map([["create", CREATE_API]]), session: SESSION });

async function load(source) {
  const dir = mkdtempSync(join(tmpdir(), "applies-when-"));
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
const row = (n) => ({ name: `crs-${n}`, score: String(80 + n) });
const body = (rows) => ({ name: "stu-a", birthday: "1696122951237", courses: rows, grade: { name: "cls-a" } });
const post = (payload) => new Request("http://t/api/c", { method: "POST", headers: HEADERS, body: JSON.stringify(payload) });

test("statementAppliesPlan：无 applies_when 返回 null；格式不合法给出 problems", () => {
  assert.equal(statementAppliesPlan(multiInsertOperation()), null);
  const plan = statementAppliesPlan(conditionalOperation());
  assert.deepEqual([...plan.arrays], [["courses", [1, 2]]]);
  assert.deepEqual(plan.problems, []);
  const bad = conditionalOperation();
  bad.statements[1].applies_when.basis = "other";
  assert.match(statementAppliesPlan(bad).problems.join(";"), /basis/);
  const readStatement = conditionalOperation();
  readStatement.statements[1].parameterized_sql = "SELECT 1";
  assert.match(statementAppliesPlan(readStatement).problems.join(";"), /只支持写语句/);
});

test("主键来源语句带条件 -> 拒绝；格式不合法 -> 拒绝", () => {
  const operation = conditionalOperation();
  operation.statements[0].applies_when = applies([1, 2]);
  assert.ok(refusalReasons(operation, CREATE_API, { sessionUserHeader: "x-session-user-id" }).some((reason) => /主键来源语句不得是条件语句/.test(reason)));
  assert.equal(emit(operation).source, null);
});

test("路由生成：条件语句包在适用变量里，注释写明适用长度与 NOT_PROVEN，校验分条件", () => {
  const { source, refused } = emit(conditionalOperation());
  assert.deepEqual(refused, []);
  assert.match(source, /NOT_PROVEN（501），不外推/);
  assert.match(source, /const applies1 = \[1\]\.includes\(len_courses\);/);
  assert.match(source, /const applies3 = \[2\]\.includes\(len_courses\);/);
  assert.match(source, /if \(!\[1, 2\]\.includes\(len_courses\)\) \{/);
  assert.match(source, /error: "unobserved array length", evidence_level: "NOT_PROVEN"/);
  assert.match(source, /if \(applies3\) \{\n\s+if \(bodyAt\(body, \["courses",1,"name"\]\) === undefined\)/);
  assert.match(source, /if \(applies1 \|\| applies3\) \{\n\s+if \(bodyAt\(body, \["courses",0,"name"\]\) === undefined\)/);
});

test("1 行请求：写学生、1 条课程、班级；不要求 courses[1]", async () => {
  const { source } = emit(conditionalOperation());
  const { route, db, cleanup } = await load(source);
  try {
    const response = await route.POST(post(body([row(0)])));
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { code: 0, msg: "", data: 4242 });
    const writes = db.calls.filter((call) => call.kind === "write");
    assert.equal(writes.length, 3);
    assert.match(writes[0].sql, /^INSERT INTO stu /);
    assert.match(writes[1].sql, /^INSERT INTO course .*VALUES \(\?[^)]*\)$/);
    assert.equal((writes[1].sql.match(/\(\?/g) ?? []).length, 1);
    assert.equal(writes[1].args[0], 4242);
    assert.deepEqual(writes[1].args.slice(1, 3), ["crs-0", "80"]);
    assert.match(writes[2].sql, /^INSERT INTO grade /);
  } finally {
    cleanup();
  }
});

test("2 行请求：学生、一条两行课程 INSERT、班级；语句 1 不执行", async () => {
  const { source } = emit(conditionalOperation());
  const { route, db, cleanup } = await load(source);
  try {
    const response = await route.POST(post(body([row(0), row(1)])));
    assert.equal(response.status, 200);
    const writes = db.calls.filter((call) => call.kind === "write");
    assert.equal(writes.length, 3);
    const course = writes.find((call) => /^INSERT INTO course /.test(call.sql));
    assert.equal((course.sql.match(/\(\?/g) ?? []).length, 2);
    assert.equal(course.args[0], 4242);
    assert.deepEqual(course.args.slice(1, 3), ["crs-0", "80"]);
    assert.ok(course.args.includes("crs-1"));
    assert.equal(writes.filter((call) => /^INSERT INTO course /.test(call.sql)).length, 1);
  } finally {
    cleanup();
  }
});

test("2 行请求缺 courses[1].name -> 400；长度 3 -> 501 NOT_PROVEN 且不执行任何 SQL；长度 0 -> 501；非数组 -> 400", async () => {
  const { source } = emit(conditionalOperation());
  const { route, db, cleanup } = await load(source);
  try {
    assert.equal((await route.POST(post(body([row(0), { score: "1" }])))).status, 400);
    for (const rows of [[row(0), row(1), row(2)], []]) {
      const response = await route.POST(post(body(rows)));
      assert.equal(response.status, 501);
      const payload = await response.json();
      assert.equal(payload.error, "unobserved array length");
      assert.equal(payload.evidence_level, "NOT_PROVEN");
    }
    assert.equal((await route.POST(post({ ...body([]), courses: "x" }))).status, 400);
    assert.equal(db.calls.length, 0);
  } finally {
    cleanup();
  }
});

test("没有 applies_when 时路由生成物不含适用条件相关代码（与旧版相同）", () => {
  const { source } = emit(multiInsertOperation());
  assert.doesNotMatch(source, /applies|unobserved array length|len_courses/);
});

// ---- 页面 ----

function pageFixture() {
  const f = buildFixture({ nested: true });
  const create = f.databaseOperations.find((entry) => entry.operation_id === "create");
  const bindingFor = (path, order) => ({ source: "body", source_path: path, placeholder: `p_${path.replace(/[^A-Za-z0-9]/g, "_")}`, statement_order: order });
  create.parameter_bindings.push(bindingFor("courses[1].name", 3), bindingFor("courses[1].score", 3));
  create.statements.push(
    { order: 1, parameterized_sql: "INSERT INTO c (name) VALUES (:p_courses_0__name)", applies_when: applies([1]) },
    { order: 3, parameterized_sql: "INSERT INTO c (name) VALUES (:p_courses_1__name)", applies_when: applies([2]) },
  );
  f.apiOperations.find((entry) => entry.operation_id === "create").request.parameters.find((p) => p.name === "courses").examples = [[{ name: "c", score: "90" }, { name: "d", score: "91" }]];
  return f;
}

const optionalHelpers = () => new Function(`${stripTypeScriptTypes(NESTED_BODY_HELPERS_OPTIONAL_SOURCE)}\nreturn { buildRequestBody };`)();

test("页面：下标 > 0 的叶子带 optionalGroup 与可选标签；下标 0 与其它字段不变；修改表单不扩大", () => {
  const result = emitFunctionalPage(pageFixture());
  assert.equal(result.refusal, null);
  const create = result.config.create.fields;
  const byName = (name) => create.find((field) => field.name === name);
  assert.equal(byName("courses[1].name").optionalGroup, "courses[1]");
  assert.equal(byName("courses[1].score").optionalGroup, "courses[1]");
  assert.match(byName("courses[1].name").label, /可选/);
  assert.equal(byName("courses[0].name").optionalGroup, undefined);
  assert.equal(byName("grade.name").optionalGroup, undefined);
  assert.ok(result.config.update.fields.every((field) => field.optionalGroup === undefined));
  assert.ok(result.deviations.some((entry) => entry.gap_id === "G3-functional-create-optional-rows"));
  assert.match(result.source, /optionalGroup/);
});

test("页面：行数不超过观察到的最大长度（下标 2 的叶子不渲染）", () => {
  const f = pageFixture();
  const create = f.databaseOperations.find((entry) => entry.operation_id === "create");
  create.parameter_bindings.push({ source: "body", source_path: "courses[2].name", placeholder: "x", statement_order: 3 });
  const names = emitFunctionalPage(f).config.create.fields.map((field) => field.name);
  assert.ok(!names.includes("courses[2].name"));
  assert.ok(names.includes("courses[1].name"));
});

test("请求体构造：第 2 行整行留空 -> 省略；填满 -> 带上；只填一部分 -> 提示且不构造", () => {
  const { buildRequestBody } = optionalHelpers();
  const fields = emitFunctionalPage(pageFixture()).config.create.fields;
  const values = { name: "s", birthday: "2023-10-01T12:00:00", "courses[0].name": "a", "courses[0].score": "1", "grade.name": "g", "grade.teacher": "t" };
  const one = buildRequestBody(fields, { ...values, "courses[1].name": "", "courses[1].score": "  " });
  assert.ok("body" in one, JSON.stringify(one));
  assert.equal(one.body.courses.length, 1);
  const two = buildRequestBody(fields, { ...values, "courses[1].name": "b", "courses[1].score": "2" });
  assert.deepEqual(two.body.courses, [{ name: "a", score: "1" }, { name: "b", score: "2" }]);
  const half = buildRequestBody(fields, { ...values, "courses[1].name": "b", "courses[1].score": "" });
  assert.match(half.error, /courses\[1\] 该行字段需全部填写/);
  const missing0 = buildRequestBody(fields, { ...values, "courses[0].name": "" });
  assert.match(missing0.error, /courses\[0\]\.name 不能为空/, "第 1 行仍是必填");
});

test("没有 applies_when 时页面与旧版相同：无 optionalGroup、不含可选行辅助函数、辅助源码未变", () => {
  const result = emitFunctionalPage(buildFixture({ nested: true }));
  assert.ok(result.config.create.fields.every((field) => !("optionalGroup" in field)));
  assert.doesNotMatch(result.source, /optionalGroup/);
  assert.ok(!result.deviations.some((entry) => entry.gap_id === "G3-functional-create-optional-rows"));
  assert.doesNotMatch(NESTED_BODY_HELPERS_SOURCE, /optionalGroup/);
});
