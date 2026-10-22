/**
 * `--verify` 全量验证（T3）暴露的两处缺陷回归：
 *  1. 生成工程的数据库层把 BIT(1) 当 Buffer 交出，响应里变成 {"type":"Buffer","data":[0]}，与 Spec 样本的布尔值不一致；
 *  2. 功能性页面检查只认 data.list，非分页列表（data 为数组）取不到行数而误判失败。
 */
import assert from "node:assert/strict";
import test from "node:test";
import { stripTypeScriptTypes } from "node:module";
import vm from "node:vm";

import { dbModule } from "../src/adapters/nextjs-mysql/scaffold.mjs";
import { responseRowCount } from "../src/validation/verify.mjs";

const ENV = { host: "H", port: "P", user: "U", password: "W", database: "D" };

/** 从生成的 db.ts 里取出 typeCast 函数并在沙箱中执行（去掉 TS 类型标注）。 */
function loadTypeCast() {
  const source = dbModule(ENV);
  const start = source.indexOf("typeCast(");
  assert.ok(start >= 0, "生成的数据库层必须声明 typeCast");
  let depth = 0;
  let end = -1;
  for (let index = source.indexOf("{", source.indexOf(") {", start)); index < source.length; index += 1) {
    if (source[index] === "{") depth += 1;
    if (source[index] === "}") {
      depth -= 1;
      if (depth === 0) {
        end = index + 1;
        break;
      }
    }
  }
  const stripped = stripTypeScriptTypes(`const holder = { ${source.slice(start, end)} };`);
  return vm.runInNewContext(`(() => { ${stripped}\n return holder.typeCast; })()`);
}

test("BIT(1) 转布尔：0 → false，1 → true，NULL → null", () => {
  const typeCast = loadTypeCast();
  const next = () => "DEFAULT";
  const bit = (bytes) => ({ type: "BIT", length: 1, buffer: () => bytes });
  assert.equal(typeCast(bit(Buffer.from([0])), next), false);
  assert.equal(typeCast(bit(Buffer.from([1])), next), true);
  assert.equal(typeCast(bit(null), next), null);
});

test("非 BIT(1) 列走驱动默认处理（含多位 BIT 与其它类型）", () => {
  const typeCast = loadTypeCast();
  const next = () => "DEFAULT";
  assert.equal(typeCast({ type: "BIT", length: 8, buffer: () => Buffer.from([1]) }, next), "DEFAULT");
  assert.equal(typeCast({ type: "VAR_STRING", length: 1, buffer: () => Buffer.from("x") }, next), "DEFAULT");
});

test("responseRowCount：分页(data.list)与非分页(data 数组)都能取到行数，其它为 null", () => {
  assert.equal(responseRowCount({ data: { list: [1, 2, 3], total: 9 } }), 3);
  assert.equal(responseRowCount({ data: [1, 2] }), 2);
  assert.equal(responseRowCount({ data: [] }), 0);
  assert.equal(responseRowCount({ data: { x: 1 } }), null);
  assert.equal(responseRowCount(null), null);
});

// ---------- 活性探针选择 ----------
import { createServer } from "node:http";
import { pickLivenessProbe } from "../src/validation/verify.mjs";

async function withServer(handler, run) {
  const server = createServer(handler);
  await new Promise((resolvePromise) => server.listen(0, "127.0.0.1", resolvePromise));
  try {
    return await run(`http://127.0.0.1:${server.address().port}`);
  } finally {
    await new Promise((resolvePromise) => server.close(resolvePromise));
  }
}

const readCase = (id, path) => ({ case_id: id, input: { method: "GET", url: `http://{{BASE_URL}}${path}`, headers: [] } });

test("pickLivenessProbe：跳过当前基线无效（目标行已被写用例删掉 → 501）的读用例，取第一个有效的", async () => {
  await withServer(
    (request, response) => {
      const gone = request.url.startsWith("/gone");
      response.writeHead(gone ? 501 : 200, { "content-type": "application/json" });
      response.end(JSON.stringify(gone ? { error: "absence" } : { code: 0, data: { list: [1] } }));
    },
    async (base) => {
      const cases = [readCase("deleted-row", "/gone?id=1"), readCase("page", "/page"), readCase("other", "/other")];
      assert.equal((await pickLivenessProbe({ base, cases, businessPaths: ["data.list"] })).case_id, "page");
      assert.equal(await pickLivenessProbe({ base, cases: [cases[0]], businessPaths: [] }), null);
    },
  );
});

test("pickLivenessProbe：声明的业务路径不存在的读用例不能当探针", async () => {
  await withServer(
    (request, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.end(JSON.stringify(request.url.startsWith("/list") ? { data: { list: [] } } : { data: { id: 1 } }));
    },
    async (base) => {
      const cases = [readCase("single", "/one"), readCase("list", "/list")];
      assert.equal((await pickLivenessProbe({ base, cases, businessPaths: ["data.list"] })).case_id, "list");
    },
  );
});
