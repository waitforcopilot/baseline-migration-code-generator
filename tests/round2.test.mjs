/**
 * 第二轮独立审计（R2-01/02/03/06）回归：每条都用会失败的反例驱动，而不是只看正例。
 */
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { existsSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import test from "node:test";
import vm from "node:vm";

import { emitPageFile } from "../src/adapters/nextjs-mysql/emit-page.mjs";
import { runLivenessCheck, summarizeValidation } from "../src/validation/verify.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE = join(ROOT, "tests", "fixtures", "spec-package");
const TS_PATH = join(ROOT, "output", "chain", "project", "node_modules", "typescript", "lib", "typescript.js");
const canRunPage = existsSync(join(FIXTURE, "spec", "components.json")) && existsSync(TS_PATH);

// ---------- R2-01 ----------
test("R2-01：下一页/查询真的改变请求参数，而不是重复固定第一页", { skip: canRunPage ? false : "缺少夹具或 typescript" }, async () => {
  const { default: ts } = await import(TS_PATH);
  const read = (name) => JSON.parse(readFileSync(join(FIXTURE, "spec", name), "utf8"));
  const apiOperations = read("api-operations.json").operations;
  const page = emitPageFile({
    componentsSpec: read("components.json"),
    behaviorsSpec: read("behaviors.json"),
    apiOperations,
    implementedOperationIds: apiOperations.map((operation) => operation.operation_id),
    routePath: "/article",
  });
  assert.ok(page.source, page.refusal);

  // 极简 React 替身：真实保存 state，setState 后重新渲染并重跑 effect。
  const states = [];
  let cursor = 0;
  let effects = [];
  const requests = [];
  const React = {
    useState(initial) {
      const index = cursor++;
      if (!(index in states)) states[index] = initial;
      return [
        states[index],
        (value) => {
          states[index] = typeof value === "function" ? value(states[index]) : value;
        },
      ];
    },
    useCallback: (fn) => fn,
    useEffect: (fn) => effects.push(fn),
  };
  const runtime = { jsx: (type, props) => ({ type, props }), jsxs: (type, props) => ({ type, props }) };
  const exports = {};
  const js = ts.transpileModule(page.source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText;
  vm.runInNewContext(js, {
    exports,
    require: (name) => (name === "react" ? React : runtime),
    fetch: async (url) => {
      requests.push(String(url));
      return Response.json({ data: { list: [] } });
    },
    URLSearchParams,
    Response,
  });
  const render = async () => {
    cursor = 0;
    effects = [];
    const tree = exports.default();
    const nodes = [];
    (function walk(node) {
      if (Array.isArray(node)) return node.forEach(walk);
      if (!node || typeof node !== "object") return;
      nodes.push(node);
      walk(node.props?.children);
    })(tree);
    for (const effect of effects) effect();
    await new Promise((r) => setTimeout(r, 0));
    return nodes;
  };
  const byBehavior = (nodes, id) => nodes.find((node) => node.props?.["data-behavior"] === id);

  let nodes = await render();
  assert.match(requests.at(-1), /pageNo=1/);
  assert.doesNotMatch(requests.at(-1), /status=/);

  (byBehavior(nodes, "click-next-page") ?? byBehavior(nodes, "next-page-unfiltered")).props.onClick();
  nodes = await render();
  assert.match(requests.at(-1), /pageNo=2/, "点击下一页后请求必须是第 2 页");

  const select = nodes.find((node) => node.type === "select");
  assert.ok(select, "必须渲染带选项的 select");
  select.props.onChange({ target: { value: "0" } });
  nodes = await render();
  assert.doesNotMatch(requests.at(-1), /status=/, "只改下拉不应触发请求，点查询才应用");

  byBehavior(nodes, "click-search").props.onClick();
  nodes = await render();
  assert.match(requests.at(-1), /status=0/, "查询必须携带 status");
  assert.match(requests.at(-1), /pageNo=1/, "查询后回到第一页");
  const optionValues = JSON.stringify(nodes.find((n) => n.type === "select").props.children);
  assert.match(optionValues, /"0"/);
});

test("R2-01：API 契约没有翻页参数时，翻页控件不挂 handler并记偏差", () => {
  const control = (index, name) => ({
    control_index: index, tag: "button", type: "button", name: null, disabled: false,
    accessible_name: name, accessible_name_source: "visible-text", visible_text: name, label_indices: [],
  });
  const page = emitPageFile({
    componentsSpec: {
      components: [
        {
          component_id: "r1", is_dom_container: true, tag: "div", rect: { x: 0, y: 0, width: 100, height: 100 },
          labels: [], controls: [control(0, "下一页")],
          repeating_structure: { is_repeating: true, array_path: "list[]", operation_id: "op", fields: [] },
        },
      ],
    },
    behaviorsSpec: { behaviors: [{ behavior_id: "n", status: "ok", matched_component_id: "r1", matched_control_index: 0, triggered_operations: ["op"] }] },
    apiOperations: [{ operation_id: "op", method: "GET", path_template: "/api/x", exact_url: "http://t/api/x", request: { parameters: [] } }],
    implementedOperationIds: ["op"],
    routePath: "/x",
  });
  assert.doesNotMatch(page.source, /setPage\(\(current\) => current \+ 1\)/);
  assert.ok(page.deviations.some((d) => d.kind === "control_behavior_unobserved" && /pagination_page/.test(d.note)));
});

// ---------- R2-02 / R2-03 ----------
async function withServer(handler, run) {
  const server = createServer(handler);
  await new Promise((r) => server.listen(0, "127.0.0.1", r));
  try {
    return await run(`http://127.0.0.1:${server.address().port}/probe`);
  } finally {
    server.close();
  }
}

test("R2-02：活性探针带上验收用例声明的请求头（缺头会被路由头守卫拒绝）", async () => {
  let state = "before";
  const seen = [];
  const handler = (req, res) => {
    seen.push(req.headers["x-required"] ?? null);
    res.setHeader("content-type", "application/json");
    if (req.headers["x-required"] !== "1") {
      res.statusCode = 400;
      return res.end(JSON.stringify({ error: "missing header" }));
    }
    res.end(JSON.stringify({ data: { name: state } }));
  };
  await withServer(handler, async (url) => {
    const liveness = await runLivenessCheck({
      url,
      probeCaseId: "c",
      businessPaths: ["data.name"],
      headers: { "x-required": "1" },
      mutateFixture: { mutate: async () => { state = "after"; }, undo: async () => { state = "before"; } },
    });
    assert.equal(liveness.verdict, "passed", JSON.stringify(liveness.problems));
    assert.ok(seen.length >= 3 && seen.every((value) => value === "1"));
  });
});

test("R2-02：改动后返回 HTTP 500 不得判 passed", async () => {
  let mutated = false;
  const handler = (req, res) => {
    if (mutated) {
      res.statusCode = 500;
      return res.end("database unavailable");
    }
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ data: { list: [1] } }));
  };
  await withServer(handler, async (url) => {
    const liveness = await runLivenessCheck({
      url,
      probeCaseId: "c",
      businessPaths: ["data"],
      mutateFixture: { mutate: async () => { mutated = true; }, undo: async () => { mutated = false; } },
    });
    assert.equal(liveness.verdict, "failed");
    assert.match(liveness.problems.join(";"), /HTTP 500/);
  });
});

test("R2-02：错误信封与仅时间戳变化判失败；真实数据变化 + 撤销恢复判通过", async () => {
  const run = async (variant) => {
    let state = "before";
    const handler = (req, res) => {
      res.setHeader("content-type", "application/json");
      if (state === "before") return res.end(JSON.stringify({ data: { list: [1] }, timestamp: 1 }));
      if (variant === "envelope") return res.end(JSON.stringify({ error: "boom" }));
      if (variant === "timestamp") return res.end(JSON.stringify({ data: { list: [1] }, timestamp: 2 }));
      return res.end(JSON.stringify({ data: { list: [1, 2] }, timestamp: 3 }));
    };
    return withServer(handler, (url) =>
      runLivenessCheck({
        url,
        probeCaseId: "c",
      businessPaths: ["data"],
        mutateFixture: { mutate: async () => { state = "after"; }, undo: async () => { state = "before"; } },
      }),
    );
  };
  assert.equal((await run("envelope")).verdict, "failed");
  assert.equal((await run("timestamp")).verdict, "failed");
  // A-01：camelCase 元数据字段（updatedAt/createdAt）只要不在声明路径内，变化就不算业务变化。
  const meta = await withServer(
    (() => {
      let n = 0;
      return (req, res) => {
        n += 1;
        res.setHeader("content-type", "application/json");
        res.end(JSON.stringify({ data: { list: [1] }, updatedAt: n }));
      };
    })(),
    (url) => runLivenessCheck({ url, probeCaseId: "c", businessPaths: ["data.list"], mutateFixture: { mutate: async () => {}, undo: async () => {} } }),
  );
  assert.equal(meta.verdict, "failed");
  assert.equal(meta.changed_after_mutation, false);
  // 未声明业务路径：不改动、not_run。
  let mutateCalls = 0;
  const undeclared = await runLivenessCheck({ url: "http://127.0.0.1:1/x", probeCaseId: "c", mutateFixture: { mutate: async () => { mutateCalls++; }, undo: async () => {} } });
  assert.equal(undeclared.verdict, "not_run");
  assert.equal(mutateCalls, 0);
  const ok = await run("data");
  assert.equal(ok.verdict, "passed", JSON.stringify(ok));
  assert.equal(ok.restored_after_undo, true);
});

test("R2-03：改动部分生效后抛错，撤销仍必须执行", async () => {
  let dirty = false;
  let undoCalls = 0;
  const handler = (req, res) => {
    res.setHeader("content-type", "application/json");
    res.end(JSON.stringify({ data: { dirty } }));
  };
  await withServer(handler, async (url) => {
    const liveness = await runLivenessCheck({
      url,
      probeCaseId: "c",
      businessPaths: ["data"],
      mutateFixture: {
        mutate: async () => {
          dirty = true; // 先写成功
          throw new Error("second statement failed");
        },
        undo: async () => {
          undoCalls++;
          dirty = false;
        },
      },
    });
    assert.equal(undoCalls, 1);
    assert.equal(dirty, false, "残留状态必须被撤销");
    assert.equal(liveness.undo_attempted, true);
    assert.equal(liveness.verdict, "failed");
  });
});

test("R2-03：撤销失败与旧形态（无预置 undo）的改动抛错必须阻断", async () => {
  const handler = (req, res) => res.end(JSON.stringify({ data: 1 }));
  await withServer(handler, async (url) => {
    const undoFails = await runLivenessCheck({
      url,
      probeCaseId: "c",
      businessPaths: ["data"],
      mutateFixture: { mutate: async () => {}, undo: async () => { throw new Error("cannot undo"); } },
    });
    assert.equal(undoFails.undo_succeeded, false);
    assert.equal(undoFails.verdict, "failed");
    const legacy = await runLivenessCheck({
      url,
      probeCaseId: "c",
      businessPaths: ["data"],
      mutateFixture: async () => { throw new Error("half done"); },
    });
    assert.equal(legacy.verdict, "failed");
    assert.match(legacy.problems.join(";"), /没有撤销动作/);
  });
});

test("R2-03：探针请求有超时，挂起的响应不会让检查永远不返回", { timeout: 60_000 }, async () => {
  const handler = () => {}; // 永不响应
  await withServer(handler, async (url) => {
    const started = Date.now();
    const liveness = await runLivenessCheck({
      url,
      probeCaseId: "c",
      businessPaths: ["data"],
      mutateFixture: { mutate: async () => {}, undo: async () => {} },
    });
    assert.equal(liveness.verdict, "failed");
    assert.ok(Date.now() - started < 45_000);
  });
});

// ---------- R2-06 ----------
test("R2-06：仅静态检查通过不是 passed；缺必需运行检查是 partial", () => {
  const staticOnly = summarizeValidation({ no_api_proxy: { verdict: "passed" }, build: null, runtime: null });
  assert.equal(staticOnly.verdict, "not_run");
  assert.equal(staticOnly.static_verdict, "passed");

  const partial = summarizeValidation({
    no_api_proxy: { verdict: "passed" },
    build: { install: { verdict: "passed" }, typecheck: { verdict: "passed" }, build: { verdict: "passed" } },
    runtime: { server: { verdict: "passed" }, requests: [{ case_id: "a", verdict: "passed" }], liveness: { verdict: "not_run" } },
  });
  assert.equal(partial.verdict, "partial");
  assert.ok(partial.missing_required.includes("liveness"));
});

test("B-01：改动前基线无效时不得执行 mutate/undo", async () => {
  for (const variant of ["http500", "error-envelope", "missing-path"]) {
    let mutates = 0;
    let undos = 0;
    const handler = (req, res) => {
      res.setHeader("content-type", "application/json");
      if (variant === "http500") {
        res.statusCode = 500;
        return res.end(JSON.stringify({ error: "db down" }));
      }
      if (variant === "error-envelope") return res.end(JSON.stringify({ success: false, error: "denied", data: { list: [] } }));
      res.end(JSON.stringify({ data: {} }));
    };
    await withServer(handler, async (url) => {
      const liveness = await runLivenessCheck({
        url,
        probeCaseId: "c",
        businessPaths: ["data.list"],
        mutateFixture: { mutate: async () => { mutates++; }, undo: async () => { undos++; } },
      });
      assert.equal(liveness.verdict, "failed", variant);
      assert.equal(mutates, 0, `${variant}: mutate 必须为 0`);
      assert.equal(undos, 0, `${variant}: undo 必须为 0`);
      assert.equal(liveness.mutation_skipped, true);
    });
  }
});
