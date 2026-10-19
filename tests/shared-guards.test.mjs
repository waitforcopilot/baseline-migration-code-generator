/**
 * 审计 A-E2E-01～04 的回归：各形态共用的缺头守卫、拒绝缺口的责任/影响措辞、page_base 证据等级注释。
 */

import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cpSync, existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { dirname, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import test from "node:test";

import { emitRouteFile } from "../src/adapters/nextjs-mysql/emit-route.mjs";
import { loadArchitecture } from "../src/architecture.mjs";
import { renderDelivery, renderHandoff } from "../src/delivery.mjs";
import { generate, refusalImpact, refusalOwnerStage } from "../src/generate-run.mjs";

const PROJECT_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FIXTURE_SPEC = join(PROJECT_ROOT, "tests", "fixtures", "spec-package");

function listOperation(dataPath, prefix) {
  return {
    operation_id: "l",
    completeness: { binding_complete: true },
    statements: [{ order: 0, parameterized_sql: "SELECT id FROM t WHERE tenant_id = :header_tenant_id LIMIT :query_pageSize OFFSET :query_pageNo_offset" }],
    parameter_bindings: [
      { source: "header", source_path: "tenant-id", placeholder: "header_tenant_id" },
      { source: "query", source_path: "pageSize", placeholder: "query_pageSize" },
      { source: "query", source_path: "pageNo", placeholder: "query_pageNo_offset", transform: "page_offset", transform_args: { page_base: 1 } },
    ],
    pagination: {
      page_base: 1,
      page_base_evidence_level: "DERIVED",
      page_base_basis: "只观察到 page=1\n线性关系来自其它形状",
      total_source: null,
    },
    response_mappings: [{ statement_order: 0, source_column: "id", target_json_path: `${prefix}.id`, transform: "identity" }],
    response_envelope: { data_path: dataPath, constants: { code: 0 } },
    result_assembly: { root_statement_order: 0 },
  };
}

const API = { operation_id: "l", method: "GET", path_template: "/api/l", request: { parameters: [{ source: "query", name: "pageNo" }, { source: "query", name: "pageSize" }] } };

async function load(source) {
  const dir = mkdtempSync(join(tmpdir(), "guards-"));
  writeFileSync(
    join(dir, "db.ts"),
    `export type BindValue = string | number | boolean | null;
export const calls: unknown[] = [];
export async function runQuery(sql: string, args: BindValue[]) { calls.push({ sql, args }); return [{ id: 1 }]; }
export async function runWrite() { throw new Error("no"); }
`,
  );
  writeFileSync(join(dir, "route.ts"), source.replace('"@/lib/db"', '"./db.ts"'));
  return {
    route: await import(pathToFileURL(join(dir, "route.ts")).href),
    db: await import(pathToFileURL(join(dir, "db.ts")).href),
    cleanup: () => rmSync(dir, { recursive: true, force: true }),
  };
}

for (const [dataPath, prefix] of [["data.list", "data.list[]"], ["data", "data[]"]]) {
  test(`A-E2E-01：${dataPath} 形态缺 header 在 SQL 之前返回 400；带头行为不变`, async () => {
    const { source, refused } = emitRouteFile({ method: "GET", operations: [listOperation(dataPath, prefix)], apiById: new Map([["l", API]]) });
    assert.deepEqual(refused, []);
    const { route, db, cleanup } = await load(source);
    try {
      const missing = await route.GET(new Request("http://t/api/l?pageNo=1&pageSize=10"));
      assert.equal(missing.status, 400);
      assert.deepEqual(await missing.json(), { error: "missing required header", header: "tenant-id", reason: "header is missing, empty or multi-valued" });
      assert.equal(db.calls.length, 0, "缺头不得执行 SQL");
      const ok = await route.GET(new Request("http://t/api/l?pageNo=1&pageSize=10", { headers: { "tenant-id": "1" } }));
      assert.equal(ok.status, 200);
      assert.equal(db.calls.length, 1);
      assert.deepEqual(db.calls[0].args, ["1", 10, 0]);
    } finally {
      cleanup();
    }
  });
}

test("A-E2E-04：page_base 注释按 Spec 的证据等级如实写，不再写成实际观察证明", () => {
  const { source } = emitRouteFile({ method: "GET", operations: [listOperation("data.list", "data.list[]")], apiById: new Map([["l", API]]) });
  assert.ok(!source.includes("实际观察证明"));
  assert.match(source, /\/\/ page_base=1：Spec 证据等级 DERIVED；依据：只观察到 page=1 线性关系来自其它形状/);
  const noLevel = listOperation("data.list", "data.list[]");
  delete noLevel.pagination.page_base_evidence_level;
  const out = emitRouteFile({ method: "GET", operations: [noLevel], apiById: new Map([["l", API]]) });
  assert.match(out.source, /证据等级 未给出/);
});

test("A-E2E-02：生成器未实现 → 责任在 code-generator；Spec 缺口保留上游；混合则两边都写", () => {
  assert.match(refusalOwnerStage(["请求侧 transform 未实现：server_now", "参数来源未实现：session"]), /^code-generator/);
  assert.match(refusalOwnerStage(["Spec 标记该操作绑定不完整：缺 x"]), /^spec-analyzer/);
  const mixed = refusalOwnerStage(["参数来源未实现：server", "存在未消解的参数绑定歧义"]);
  assert.ok(mixed.includes("code-generator") && mixed.includes("spec-analyzer"));
});

test("A-E2E-03：影响措辞按是否共享路由区分 501 / 404，不一律写 404", () => {
  const apiById = new Map([
    ["a", { method: "GET", path_template: "/p" }],
    ["b", { method: "GET", path_template: "/p" }],
    ["c", { method: "DELETE", path_template: "/q" }],
    ["d", { method: "DELETE", path_template: "/p" }],
  ]);
  const implemented = [{ operation_id: "a", method: "GET", path_template: "/p" }];
  assert.match(refusalImpact("b", apiById, implemented), /501/);
  assert.ok(!/404/.test(refusalImpact("b", apiById, implemented)));
  assert.match(refusalImpact("c", apiById, implemented), /404/);
  const other = refusalImpact("d", apiById, implemented);
  assert.ok(!/404|501/.test(other) && /未在本包验证/.test(other));
  assert.match(refusalImpact("zzz", apiById, implemented), /没有对应的 API/);
});

test("A-E2E2-01：空串与全空白的 header 同样视为缺失，在 SQL 之前返回 400", async () => {
  for (const [dataPath, prefix] of [["data.list", "data.list[]"], ["data", "data[]"]]) {
    const { source } = emitRouteFile({ method: "GET", operations: [listOperation(dataPath, prefix)], apiById: new Map([["l", API]]) });
    const { route, db, cleanup } = await load(source);
    try {
      for (const value of ["", "   "]) {
        const response = await route.GET(new Request("http://t/api/l?pageNo=1&pageSize=10", { headers: { "tenant-id": value } }));
        assert.equal(response.status, 400, `${dataPath} header=${JSON.stringify(value)}`);
      }
      assert.equal(db.calls.length, 0);
    } finally {
      cleanup();
    }
  }
});

test("A-E2E2-02：生成器内部拒绝（transform 未实现）进入共享路由的 refusedShapes，线上 501 带真实原因且不查库", async () => {
  const good = listOperation("data.list", "data.list[]");
  const bad = listOperation("data.list", "data.list[]");
  bad.operation_id = "bad";
  bad.parameter_bindings = [
    ...bad.parameter_bindings,
    { source: "query", source_path: "createTime", placeholder: "query_createTime", transform: "iso8601_to_mysql_datetime" },
  ];
  const badApi = {
    operation_id: "bad",
    method: "GET",
    path_template: "/api/l",
    request: { parameters: ["pageNo", "pageSize", "createTime"].map((name) => ({ source: "query", name })) },
  };
  // 注意：不通过 refusedOperations 传入 —— 拒绝必须由 emitRouteFile 自己产生并写入守卫。
  const { source, refused } = emitRouteFile({ method: "GET", operations: [good, bad], apiById: new Map([["l", API], ["bad", badApi]]) });
  assert.equal(refused.length, 1);
  const { route, db, cleanup } = await load(source);
  try {
    const response = await route.GET(new Request("http://t/api/l?pageNo=1&pageSize=10&createTime=x", { headers: { "tenant-id": "1" } }));
    assert.equal(response.status, 501);
    const body = await response.json();
    assert.match(body.reason, /iso8601_to_mysql_datetime/);
    assert.match(body.reason, /未实现/);
    assert.equal(db.calls.length, 0);
  } finally {
    cleanup();
  }
});

test("A-E2E2-03 / E-05：DELIVERY 不再一刀切 404，并说明 complete 的含义；HANDOFF 同样", () => {
  const writer = { gaps: [], files: [], packageId: "p", packageVersion: "1", producer: { version: "0" } };
  const architecture = { adapter_id: "a", package_manager: "npm", decided_by: "t", database: { env_var_names: {} } };
  const implementationMap = { implemented: [], refused: [], frontend: { generated: false, reason: "r" } };
  const delivery = renderDelivery({ writer, implementationMap, architecture, validation: {} });
  assert.ok(!delivery.includes("调用方会得到 404，而不是默认值"));
  assert.match(delivery, /501/);
  assert.match(delivery, /404/);
  assert.match(delivery, /生成范围内无阻断缺口.{0,3}不是业务验收通过/);
  const handoff = renderHandoff({
    writer,
    input: { identity: { package_id: "s", package_version: "1", status: "complete", read_from: "x" } },
    implementationMap,
    architecture,
    validation: {},
  });
  assert.match(handoff, /仅表示生成范围内无阻断缺口，不是业务验收通过/);
});

test("E-05：带 header 绑定的已生成操作产生非阻断缺口 G5-header-required-*", () => {
  const dir = mkdtempSync(join(tmpdir(), "header-gap-"));
  try {
    const spec = join(dir, "spec");
    cpSync(FIXTURE_SPEC, spec, { recursive: true });
    const dbPath = join(spec, "spec", "database-operations.json");
    const dbOps = JSON.parse(readFileSync(dbPath, "utf8"));
    const manifest = JSON.parse(readFileSync(join(spec, "spec", "spec-manifest.json"), "utf8"));
    const target = dbOps.operations.find((operation) => manifest.readiness.operations_generatable.includes(operation.operation_id));
    // 未被 SQL 引用的 header 绑定：只为让守卫与缺口生成，不改变 SQL。
    target.parameter_bindings.push({ source: "header", source_path: "x-scope", placeholder: "header_unused", value: "1" });
    const bytes = Buffer.from(JSON.stringify(dbOps, null, 2));
    writeFileSync(dbPath, bytes);
    const packagePath = join(spec, "manifest.json");
    const packageManifest = JSON.parse(readFileSync(packagePath, "utf8"));
    const entry = packageManifest.files.find((file) => file.path === "spec/database-operations.json");
    entry.bytes = bytes.length;
    entry.sha256 = createHash("sha256").update(bytes).digest("hex");
    writeFileSync(packagePath, JSON.stringify(packageManifest, null, 2));

    const architecture = loadArchitecture(join(PROJECT_ROOT, "examples", "fixture-architecture.json"));
    const { writer, implementationMap } = generate({ specRoot: spec, architecture, outDir: join(dir, "code") });
    assert.ok(implementationMap.implemented.some((item) => item.operation_id === target.operation_id));
    const gap = writer.gaps.find((item) => item.id === `G5-header-required-${target.operation_id}`);
    assert.ok(gap, "应有 header 必填缺口");
    assert.equal(gap.blocking, false);
    assert.match(gap.why, /缺失、为空、全空白或含逗号（多值拼接）时在执行 SQL 之前返回 400/);
    assert.match(gap.why, /不是 Spec 观察到的行为/);
    assert.match(gap.why, /不校验头值本身是否合法租户/);
    assert.match(gap.why, /x-scope 的观察值都是整数形态/);
    assert.match(gap.why, /规范整数/);
    assert.match(gap.why, /原值判断/);
    assert.match(gap.why, /未观察取值（如 -1、7、超大整数）会查表后得到空结果或 501/);
    assert.ok(existsSync(writer.absolute(implementationMap.implemented[0].file)));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

function objectOperation() {
  return {
    operation_id: "o",
    completeness: { binding_complete: true },
    statements: [{ order: 0, parameterized_sql: "SELECT id FROM t WHERE id = :query_id AND tenant_id = :header_tenant_id" }],
    parameter_bindings: [
      { source: "query", source_path: "id", placeholder: "query_id" },
      { source: "header", source_path: "tenant-id", placeholder: "header_tenant_id" },
    ],
    response_mappings: [{ statement_order: 0, source_column: "id", target_json_path: "data.id", transform: "identity", evidence_level: "DERIVED" }],
    response_envelope: { data_path: null, payload_path: "data", payload_kind: "object", payload_evidence_level: "DERIVED", constants: { code: 0 } },
    result_assembly: { root_statement_order: 0, root_target_json_path: "data", root_kind: "object", evidence_level: "DERIVED" },
    pagination: { total_source: null },
  };
}

test("A-E2E3-01：多值/逗号分隔的 header 在三种形态下都在 SQL 之前返回 400；单值行为不变", async () => {
  const objectApi = { operation_id: "o", method: "GET", path_template: "/api/o", request: { parameters: [{ source: "query", name: "id" }] } };
  const shapes = [
    { name: "data.list", op: listOperation("data.list", "data.list[]"), api: API, id: "l", url: "http://t/api/l?pageNo=1&pageSize=10" },
    { name: "data 数组", op: listOperation("data", "data[]"), api: API, id: "l", url: "http://t/api/l?pageNo=1&pageSize=10" },
    { name: "单对象", op: objectOperation(), api: objectApi, id: "o", url: "http://t/api/o?id=1" },
  ];
  for (const shape of shapes) {
    const { source, refused } = emitRouteFile({ method: "GET", operations: [shape.op], apiById: new Map([[shape.id, shape.api]]) });
    assert.deepEqual(refused, [], shape.name);
    const { route, db, cleanup } = await load(source);
    try {
      for (const value of ["1, 2", "1,", ", 1", "\t, 1"]) {
        const response = await route.GET(new Request(shape.url, { headers: { "tenant-id": value } }));
        assert.equal(response.status, 400, `${shape.name} header=${JSON.stringify(value)}`);
        const body = await response.json();
        assert.equal(body.error, "missing required header");
        assert.match(body.reason, /multi-valued/);
      }
      assert.equal(db.calls.length, 0, `${shape.name}：多值头不得执行 SQL`);
      const ok = await route.GET(new Request(shape.url, { headers: { "tenant-id": "1" } }));
      assert.equal(ok.status, 200, shape.name);
      assert.equal(db.calls.length, 1, shape.name);
    } finally {
      cleanup();
    }
  }
});

function withObservedHeader(operation, value) {
  const copy = structuredClone(operation);
  for (const binding of copy.parameter_bindings) if (binding.source === "header") binding.value = value;
  return copy;
}

function formShapes(observed) {
  const objectApi = { operation_id: "o", method: "GET", path_template: "/api/o", request: { parameters: [{ source: "query", name: "id" }] } };
  return [
    { name: "data.list", op: withObservedHeader(listOperation("data.list", "data.list[]"), observed), api: API, id: "l", url: "http://t/api/l?pageNo=1&pageSize=10" },
    { name: "data 数组", op: withObservedHeader(listOperation("data", "data[]"), observed), api: API, id: "l", url: "http://t/api/l?pageNo=1&pageSize=10" },
    { name: "单对象", op: withObservedHeader(objectOperation(), observed), api: objectApi, id: "o", url: "http://t/api/o?id=1" },
  ];
}

async function statusFor(shape, headerValue) {
  const { source } = emitRouteFile({ method: "GET", operations: [shape.op], apiById: new Map([[shape.id, shape.api]]) });
  const { route, db, cleanup } = await load(source);
  try {
    const response = await route.GET(new Request(shape.url, { headers: { "tenant-id": headerValue } }));
    return { status: response.status, calls: db.calls.length, body: await response.json() };
  } finally {
    cleanup();
  }
}

test("A-E2E4-01：观察值为整数形态时，非整数形态的 header 在三种形态下都在 SQL 之前 400", async () => {
  // 全角数字 "１" 的 UTF-8 字节按 latin1 解码（Fetch 的 Headers 只接受 latin1，真实服务器收到的就是这种形态）。
  const fullWidth = Buffer.from("１", "utf8").toString("latin1");
  for (const shape of formShapes("1")) {
    // "1\u00a0"：字节 0xA0 的 latin1 形态；trim 会吃掉它，但原值进 SQL 后 MySQL 仍当成 1（A-E2E5-01）。
    // "01"/"0001"/"-0"/"+1"：前导零等非规范整数，MySQL 数值比较仍等于 1（A-E2E5-02）。
    for (const bad of ["1abc", "1 2", "abc", "1,2", "-", fullWidth, "1\u00a0", "\u00a01", "01", "0001", "-0", "+1"]) {
      const result = await statusFor(shape, bad);
      assert.equal(result.status, 400, `${shape.name} ${JSON.stringify(bad)}`);
      assert.equal(result.calls, 0, `${shape.name} ${JSON.stringify(bad)} 不得执行 SQL`);
      assert.match(result.body.reason, /not integer-like/);
    }
    // 规范整数形态放行（含负数、0、未观察过的取值）：Spec 只证明了形态，没有证明取值范围，
    // 形态合法的未观察取值会查表得到空结果，不在此校验。" 1 " 的外层空白由 HTTP/Headers 解析去掉，到守卫时已是 "1"。
    for (const good of ["1", "-1", "7", "0", " 1 "]) {
      const result = await statusFor(shape, good);
      assert.equal(result.status, 200, `${shape.name} ${JSON.stringify(good)}`);
      assert.equal(result.calls, 1);
    }
  }
});

test("A-E2E4-01：观察值不是整数形态时不加整数校验，仍受缺失/空/逗号规则", async () => {
  for (const shape of formShapes("abc")) {
    const pass = await statusFor(shape, "1abc");
    assert.equal(pass.status, 200, `${shape.name}：不做更多假设`);
    assert.equal(pass.calls, 1);
    const comma = await statusFor(shape, "1,2");
    assert.equal(comma.status, 400);
    assert.equal(comma.calls, 0);
    assert.ok(!/integer-like/.test(comma.body.reason));
  }
});
