/**
 * 功能性页面：主子表嵌套请求体。展平路径（courses[0].name、grade.name）渲染成叶子输入，
 * 提交时按同一路径规则（[n] 数组下标，其余对象键）构造嵌套请求体；单表页面与改动前逐字节一致。
 */

import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripTypeScriptTypes } from "node:module";
import test from "node:test";

import {
  NESTED_BODY_HELPERS_SOURCE,
  emitFunctionalPage,
  parseBodyPath,
} from "../src/adapters/nextjs-mysql/emit-functional-page.mjs";
import { buildFixture } from "./fixtures/functional-nested-fixture.mjs";

const emitNested = () => emitFunctionalPage(buildFixture({ nested: true }));
const helpers = () => new Function(`${stripTypeScriptTypes(NESTED_BODY_HELPERS_SOURCE)}\nreturn { setAtPath, valueAtPath, buildRequestBody };`)();

test("parseBodyPath：[n] 是数组下标，其余是对象键", () => {
  assert.deepEqual(parseBodyPath("name"), ["name"]);
  assert.deepEqual(parseBodyPath("courses[0].name"), ["courses", 0, "name"]);
  assert.deepEqual(parseBodyPath("grade.teacher"), ["grade", "teacher"]);
  assert.deepEqual(parseBodyPath("a[1][2].b.c"), ["a", 1, 2, "b", "c"]);
});

test("嵌套叶子字段渲染：create 按展平路径渲染叶子，不再渲染 array/object 整体", () => {
  const result = emitNested();
  assert.equal(result.refusal, null);
  const names = result.config.create.fields.map((field) => field.name);
  assert.deepEqual(names, ["name", "birthday", "courses[0].name", "courses[0].score", "grade.name", "grade.teacher"]);
  assert.ok(!names.includes("courses") && !names.includes("grade"));
  const leaf = (name) => result.config.create.fields.find((field) => field.name === name);
  assert.deepEqual(leaf("courses[0].name").path, ["courses", 0, "name"]);
  assert.deepEqual(leaf("grade.teacher").path, ["grade", "teacher"]);
  assert.equal(leaf("courses[0].name").label, "courses[0].name", "标签用路径");
  assert.equal(leaf("birthday").path, undefined, "扁平字段不带 path");
  assert.match(result.source, /buildRequestBody\(fields, values\)/);
  assert.match(result.source, /function setAtPath/);
});

test("叶子类型沿用 kind 推断：绑定了日期转换 → datetime；示例是数字 → number；示例是字符串 → text", () => {
  const f = buildFixture({ nested: true });
  f.databaseOperations.find((entry) => entry.operation_id === "create").parameter_bindings.find((binding) => binding.source_path === "courses[0].score").transform = "epoch_ms_to_mysql_datetime";
  const result = emitFunctionalPage(f);
  const create = result.config.create.fields;
  assert.equal(create.find((field) => field.name === "courses[0].score").kind, "datetime");
  const update = result.config.update.fields;
  assert.equal(update.find((field) => field.name === "courses[0].score").kind, "number", "update 的示例 score 是数字");
  assert.equal(update.find((field) => field.name === "courses[0].name").kind, "text");
});

test("修改：子表字段无法回填 → 列为必填输入，标签注明需手工提供，并记 G3-functional-update-child-ids-manual；主键仍取扁平 id", () => {
  const result = emitNested();
  const update = result.config.update;
  assert.equal(update.idField, "id", "嵌套的 courses[0].id 不会被当成主键字段");
  const names = update.fields.map((field) => field.name);
  assert.deepEqual(names, ["name", "courses[0].studentId", "courses[0].name", "courses[0].score", "courses[0].id", "grade.id", "grade.name", "grade.teacher"]);
  for (const field of update.fields.filter((entry) => entry.path)) assert.match(field.label, /需手工提供，Spec 未采集到子表读取/);
  const gap = result.deviations.find((entry) => entry.gap_id === "G3-functional-update-child-ids-manual");
  assert.ok(gap);
  assert.match(gap.text, /courses\[0\]\.id/);
  assert.match(gap.text, /grade\.id/);
});

test("嵌套请求体构造：路径 → 对象/数组；扁平字段仍是顶层键；类型转换沿用", () => {
  const { buildRequestBody } = helpers();
  const result = emitNested();
  const values = {
    name: "stu",
    birthday: "2023-10-01T12:00:00",
    "courses[0].name": "math",
    "courses[0].score": "90",
    "grade.name": "class1",
    "grade.teacher": "t1",
  };
  const built = buildRequestBody(result.config.create.fields, values);
  assert.ok("body" in built, JSON.stringify(built));
  assert.equal(built.body.name, "stu");
  assert.equal(typeof built.body.birthday, "string", "sendAs=string 的时间发字符串毫秒");
  assert.deepEqual(built.body.courses, [{ name: "math", score: "90" }]);
  assert.deepEqual(built.body.grade, { name: "class1", teacher: "t1" });
  // 数字叶子（update 的 score）发 number；多级下标
  const updateValues = { name: "s", "courses[0].studentId": "7", "courses[0].name": "m", "courses[0].score": "88", "courses[0].id": "5", "grade.id": "6", "grade.name": "g", "grade.teacher": "t" };
  const updated = buildRequestBody(result.config.update.fields, updateValues);
  assert.deepEqual(updated.body.courses, [{ studentId: 7, name: "m", score: 88, id: 5 }]);
  assert.deepEqual(updated.body.grade, { id: 6, name: "g", teacher: "t" });
  // 空值与非法数字报错
  assert.deepEqual(buildRequestBody(result.config.create.fields, { ...values, "grade.teacher": " " }), { error: "字段 grade.teacher 不能为空" });
  assert.match(buildRequestBody(result.config.update.fields, { ...updateValues, "courses[0].id": "x" }).error, /courses\[0\]\.id 不是有效数字/);
  // 下标 1 的叶子：沿途建数组
  const deep = {};
  helpers().setAtPath(deep, ["rows", 1, "v"], 3);
  assert.ok(Array.isArray(deep.rows) && deep.rows[1].v === 3);
});

test("扁平（单表）字段表单不变：与改动前（HEAD）生成的黄金文件逐字节一致，且不含嵌套辅助代码", () => {
  const result = emitFunctionalPage(buildFixture({ nested: false }));
  assert.equal(result.refusal, null);
  assert.equal(result.source, readFileSync(new URL("./fixtures/golden/functional-page-flat.tsx", import.meta.url), "utf8"));
  assert.ok(!result.source.includes("setAtPath"));
  assert.ok(result.config.create.fields.every((field) => field.path === undefined));
  assert.ok(!result.deviations.some((entry) => entry.gap_id === "G3-functional-update-child-ids-manual"));
});
