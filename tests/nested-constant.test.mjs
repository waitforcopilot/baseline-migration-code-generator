/**
 * 信封常量：只输出顶层键（code、msg）；含 . 或 [ 的嵌套路径常量不输出，并记非阻断缺口 G3-nested-constant-not-emitted-*。
 */

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { loadArchitecture } from "../src/architecture.mjs";
import { emitRouteFile } from "../src/adapters/nextjs-mysql/emit-route.mjs";

const OP_ID = "get-config";
const SQL = "SELECT id, name FROM t_config WHERE id = :query_id AND deleted = 0";
const SECRET = "own-g135-main.key";

function operation(constants) {
  return {
    operation_id: OP_ID,
    completeness: { binding_complete: true },
    statements: [{ order: 0, parameterized_sql: SQL }],
    parameter_bindings: [{ source: "query", source_path: "id", placeholder: "query_id" }],
    response_mappings: [
      { statement_order: 0, source_column: "id", target_json_path: "data.id", transform: "identity", evidence_level: "DERIVED" },
      { statement_order: 0, source_column: "name", target_json_path: "data.name", transform: "identity", evidence_level: "DERIVED" },
    ],
    response_envelope: { data_path: null, evidence_level: "NOT_PROVEN", payload_path: "data", payload_kind: "object", payload_evidence_level: "DERIVED", constants },
    result_assembly: { root_statement_order: 0, root_target_json_path: "data", root_kind: "object", evidence_level: "DERIVED" },
    pagination: { total_source: null },
  };
}

const API = { operation_id: OP_ID, method: "GET", path_template: "/api/config/get", request: { parameters: [{ source: "query", name: "id" }] } };
const emit = (constants) => emitRouteFile({ method: "GET", operations: [operation(constants)], apiById: new Map([[OP_ID, API]]) });

test("嵌套路径常量不以点号字面键输出，顶层常量保留", () => {
  const { source } = emit({ code: 0, msg: "", "data.key": SECRET, "data[0].x": "v" });
  assert.ok(source.includes('"code": 0,') && source.includes('"msg": "",'));
  assert.ok(!source.includes('"data.key"') && !source.includes("data[0]") && !source.includes(SECRET));
});

test("只有顶层常量时生成物与未带嵌套常量时逐字节相同", () => {
  assert.equal(emit({ code: 0, msg: "" }).source, emit({ code: 0, msg: "", "data.key": SECRET }).source);
});

const CONFIG135 = "/Users/waitforpro/source/baseline/output/collector-runs/_downstream-trial55/config-135-spec";
test("集成：参数配置 Spec 带 G3-nested-constant-not-emitted 缺口，缺口文字不含常量值", { skip: existsSync(CONFIG135) ? false : "缺少 config-135 Spec 包" }, async () => {
  const { generate } = await import("../src/generate-run.mjs");
  const dir = mkdtempSync(join(tmpdir(), "nested-const-"));
  try {
    const archPath = join(dir, "arch.json");
    writeFileSync(archPath, JSON.stringify({
      $schema: "baseline/code-generator/architecture/v1",
      decided_by: "test",
      backend: { language: "typescript", framework: "next", api_style: "route-handlers" },
      database: { engine: "mysql", driver: "mysql2" },
      session: { user_id: { source: "request_header", header: "x-session-user-id" } },
    }));
    const { writer } = generate({ specRoot: CONFIG135, architecture: loadArchitecture(archPath), outDir: join(dir, "out") });
    const gap = writer.gaps.find((entry) => entry.id.startsWith("G3-nested-constant-not-emitted-"));
    assert.ok(gap && gap.blocking === false);
    assert.match(gap.what, /data\.key/);
    assert.ok(!JSON.stringify(gap).includes(SECRET));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
