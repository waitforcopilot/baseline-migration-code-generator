/**
 * 功能性页面：多个读操作候选时的主表对象读选择，以及用子表读取回填修改表单。
 */
import assert from "node:assert/strict";
import test from "node:test";

import { emitFunctionalPage } from "../src/adapters/nextjs-mysql/emit-functional-page.mjs";
import { buildChildrenFixture } from "./fixtures/functional-children-fixture.mjs";

const gapIds = (result) => result.deviations.map((entry) => entry.gap_id);

test("主表对象读：子表单对象读取与主表读取字段重合数相同（并列）时，按外键证据排除子表读取，仍选主表读取，修改/删除/批删控件在", () => {
  const result = emitFunctionalPage(buildChildrenFixture());
  assert.equal(result.refusal, null);
  assert.equal(result.config.get.path, "/api/get");
  assert.equal(result.config.get.param, "id");
  assert.equal(result.config.pkField, "id");
  assert.ok(result.config.update && result.config.update.idField === "id");
  assert.ok(!gapIds(result).includes("G3-functional-update-missing"));
  assert.ok(!gapIds(result).includes("G3-functional-get-ambiguous"));
});

test("主表对象读：重合数唯一最高才选（另一个非子表的低重合读取不影响）", () => {
  const result = emitFunctionalPage(buildChildrenFixture({ extraObjectRead: ["id"] }));
  assert.equal(result.config.get.path, "/api/get");
  assert.ok(result.config.update);
});

test("主表对象读：非子表候选重合数并列最高 → 不猜，记 G3-functional-get-ambiguous，修改控件不渲染", () => {
  const result = emitFunctionalPage(buildChildrenFixture({ extraObjectRead: ["id", "name"] }));
  assert.equal(result.refusal, null);
  assert.equal(result.config.get, null);
  assert.equal(result.config.update, null);
  assert.equal(result.config.pkField, null);
  assert.ok(gapIds(result).includes("G3-functional-get-ambiguous"));
  assert.ok(!gapIds(result).includes("G3-functional-get-missing"), "不是“没有读取”，是歧义");
});

test("子表回填：数组响应取 [0]，单对象直接取；叶子按数据库列对应到返回字段", () => {
  const result = emitFunctionalPage(buildChildrenFixture());
  const children = result.config.update.children;
  assert.equal(children.length, 2);
  const course = children.find((child) => child.path === "/api/course/list");
  const grade = children.find((child) => child.path === "/api/grade/get");
  assert.equal(course.array, true);
  assert.equal(course.param, "parentId");
  assert.deepEqual(course.fields, [
    { name: "courses[0].studentId", key: "studentId" },
    { name: "courses[0].name", key: "name" },
    { name: "courses[0].score", key: "score" },
    { name: "courses[0].id", key: "id" },
  ]);
  assert.equal(grade.array, false);
  assert.deepEqual(grade.fields, [
    { name: "grade.id", key: "id" },
    { name: "grade.name", key: "name" },
    { name: "grade.teacher", key: "teacher" },
  ]);
  assert.match(result.source, /childBody\.data\[0\]/);
  assert.match(result.source, /CONFIG\.update\.children/);
  assert.ok(gapIds(result).includes("G3-functional-update-child-backfill"));
  assert.ok(!gapIds(result).includes("G3-functional-update-child-ids-manual"));
  for (const field of result.config.update.fields.filter((entry) => entry.path)) assert.match(field.label, /由子表读取回填/);
});

test("子表回填：返回字段缺某叶子 → 该叶子仍为“需手工提供”，其余回填", () => {
  const result = emitFunctionalPage(buildChildrenFixture({ gradeFields: ["name", "teacher"] }));
  const grade = result.config.update.children.find((child) => child.path === "/api/grade/get");
  assert.deepEqual(grade.fields.map((field) => field.name), ["grade.name", "grade.teacher"]);
  const gradeId = result.config.update.fields.find((field) => field.name === "grade.id");
  assert.match(gradeId.label, /需手工提供/);
  const manual = result.deviations.find((entry) => entry.gap_id === "G3-functional-update-child-ids-manual");
  assert.ok(manual && /grade\.id/.test(manual.text) && !/grade\.name/.test(manual.text));
});

test("无外键证据（create 没有 last_insert_id 绑定）→ 不回填，回退到手工提供；读取不抢主表读取", () => {
  const result = emitFunctionalPage(buildChildrenFixture({ link: false, gradeFields: ["teacher"] }));
  assert.equal(result.config.get.path, "/api/get");
  assert.equal(result.config.update.children, undefined);
  assert.ok(!/CONFIG\.update\.children/.test(result.source));
  assert.ok(!gapIds(result).includes("G3-functional-update-child-backfill"));
  assert.ok(gapIds(result).includes("G3-functional-update-child-ids-manual"));
  for (const field of result.config.update.fields.filter((entry) => entry.path)) assert.match(field.label, /需手工提供，Spec 未采集到子表读取/);
});
