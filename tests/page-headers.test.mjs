/**
 * 前端页面：取数请求头、显式空列标记、不写死采集到的数据行。
 */

import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";

import { loadArchitecture } from "../src/architecture.mjs";
import { emitPageFile } from "../src/adapters/nextjs-mysql/emit-page.mjs";

const OP = "list-op";
const SAMPLE_ROW_TEXT = "CAPTURED-SAMPLE-ROW-VALUE";
const SAMPLE_DATE_TEXT = "2023-11-15 06:13:20";

function label(text, x, y, binding) {
  return { label_index: 0, text, rect: { x, y, width: 80, height: 20 }, style: {}, data_binding: binding };
}
const STATIC = { bound: false, reason: "no_matching_field_value", row_index: null };

function components() {
  return {
    components: [
      {
        component_id: "region-1",
        is_dom_container: true,
        tag: "table",
        rect: { x: 0, y: 100, width: 800, height: 400 },
        computed_style: {},
        controls: [],
        labels: [
          // 表头（区域顶部一行）
          label("编号", 10, 110, STATIC),
          label("创建时间", 600, 110, STATIC),
          // 某一数据行里没能对上响应字段的单元格（格式化后的日期）：不是表头，也不能当文案写进页面
          label(SAMPLE_DATE_TEXT, 400, 300, STATIC),
          // 已绑定的 id 列
          label("3461", 10, 300, { bound: true, row_index: 0, target_json_path: "data.list[].id" }),
        ],
        repeating_structure: { is_repeating: true, array_path: "data.list[]", operation_id: OP, fields: [{ target_json_path: "data.list[].id", field: "id" }] },
      },
      // 数据行子区域（被采集到的 <tr>）：内容是样本数据
      {
        component_id: "region-2",
        is_dom_container: true,
        tag: "tr",
        rect: { x: 0, y: 140, width: 800, height: 40 },
        computed_style: {},
        controls: [],
        labels: [label(SAMPLE_ROW_TEXT, 100, 150, { bound: false, reason: "value_equality_only_no_corroboration", row_index: null })],
        repeating_structure: { is_repeating: false },
      },
    ],
  };
}

function api(overrides = {}) {
  return [{ operation_id: OP, method: "GET", path_template: "/api/list", exact_url: "http://t/api/list?pageNo=1&pageSize=20", request: { parameters: [] }, ...overrides }];
}
function dbOperation(bindings) {
  return [{ operation_id: OP, parameter_bindings: bindings }];
}
const TENANT = { source: "header", source_path: "tenant-id", placeholder: "header_tenant_id", value: "1" };

function emit(extra = {}) {
  return emitPageFile({
    componentsSpec: components(),
    behaviorsSpec: { behaviors: [] },
    apiOperations: api(),
    implementedOperationIds: [OP],
    routePath: "/p",
    databaseOperations: dbOperation([TENANT]),
    ...extra,
  });
}

test("取数请求带驱动操作的 header 绑定默认值（Spec 观察值），并进非阻断缺口；不写死头名", () => {
  const { source, deviations, request_headers: headers, refusal } = emit();
  assert.equal(refusal, null);
  assert.deepEqual(headers, { "tenant-id": "1" });
  assert.match(source, /const REQUEST_HEADERS: Record<string, string> = \{"tenant-id":"1"\};/);
  assert.match(source, /headers: \{ accept: "application\/json", \.\.\.REQUEST_HEADERS \}/);
  const note = deviations.find((entry) => entry.gap_id === "G3-frontend-header-default-tenant-id");
  assert.ok(note, "应有 header 默认值缺口");
  assert.match(note.note, /Spec 无法区分它是请求头、会话派生还是常量/);
});

test("没有 header 绑定的取数操作不带额外头；架构 request_headers 覆盖默认值，没被绑定的覆盖值只记未使用", () => {
  const none = emit({ databaseOperations: dbOperation([]) });
  assert.deepEqual(none.request_headers, {});
  assert.match(none.source, /REQUEST_HEADERS: Record<string, string> = \{\};/);
  const overridden = emit({ requestHeaderOverrides: { "tenant-id": "7", "x-other": "1" } });
  assert.deepEqual(overridden.request_headers, { "tenant-id": "7" });
  assert.match(overridden.source, /\{"tenant-id":"7"\}/);
  assert.ok(!overridden.source.includes("x-other"));
  assert.ok(overridden.deviations.some((entry) => entry.gap_id === "G3-frontend-header-override-unused-x-other"));
  assert.match(overridden.deviations.find((entry) => entry.gap_id === "G3-frontend-header-default-tenant-id").note, /frontend\.request_headers 提供/);
});

test("header 绑定没有观察值也没有覆盖 → 拒绝生成页面", () => {
  const result = emit({ databaseOperations: dbOperation([{ ...TENANT, value: null }]) });
  assert.equal(result.source, null);
  assert.match(result.refusal, /没有观察值/);
});

test("取数操作绑定会话来源：未声明会话来源 → 拒绝并写明；声明了也不把会话用户写死进页面 → 拒绝", () => {
  const session = { source: "session", source_path: "data.user.id", placeholder: "session_user_id", value: null };
  const undeclared = emit({ databaseOperations: dbOperation([TENANT, session]) });
  assert.equal(undeclared.source, null);
  assert.match(undeclared.refusal, /架构未声明会话来源/);
  const declared = emit({ databaseOperations: dbOperation([TENANT, session]), sessionHeader: "x-session-user-id" });
  assert.equal(declared.source, null);
  assert.match(declared.refusal, /不能写死会话用户/);
});

test("采集到的数据行子区域不写进页面；数据单元格文本不当表头；无法证明来源的列有显式空列标记", () => {
  const { source, deviations } = emit();
  assert.ok(!source.includes(SAMPLE_ROW_TEXT), "数据行子区域的样本文案不得出现在页面里");
  assert.ok(!source.includes(SAMPLE_DATE_TEXT), "未能对上响应字段的数据单元格文本不得出现在页面里");
  assert.ok(deviations.some((entry) => entry.kind === "repeated_row_regions_not_rendered"));
  // 真正的表头仍逐字渲染
  assert.match(source, /<th[^>]*>\{"编号"\}<\/th>/);
  // 孤立数据列：以位置标识，表头与单元格都有显式标记
  assert.match(source, /<th data-unbound-column="x400" title="来源未证明" \/>/);
  assert.match(source, /<td data-field-unprovable="x400" data-unbound-column="x400" title="来源未证明"/);
  assert.ok(deviations.some((entry) => entry.kind === "column_without_provable_field" && entry.text === "x400"));
  // 已绑定列仍按数据渲染
  assert.match(source, /data-field="id"[^>]*>\{String\(row\["id"\] \?\? ""\)\}/);
});

test("表头列没有可证明字段时，表头与单元格都带 data-unbound-column 标记", () => {
  const { source } = emit();
  assert.match(source, /<th data-unbound-column="创建时间" title="来源未证明"/);
  assert.match(source, /<td data-field-unprovable="创建时间" data-unbound-column="创建时间" title="来源未证明"/);
});

test("架构输入 frontend.request_headers 的校验与小写归一", () => {
  const dir = mkdtempSync(join(tmpdir(), "arch-fe-"));
  try {
    const base = {
      $schema: "baseline/code-generator/architecture/v1",
      decided_by: "t",
      backend: { language: "typescript", framework: "next", api_style: "route-handlers" },
      database: { engine: "mysql", driver: "mysql2" },
    };
    const write = (frontend) => {
      const path = join(dir, "a.json");
      writeFileSync(path, JSON.stringify({ ...base, frontend }));
      return path;
    };
    assert.deepEqual(loadArchitecture(write({ framework: "next" })).frontend.request_headers, {});
    assert.deepEqual(loadArchitecture(write({ framework: "next", request_headers: { "Tenant-Id": "2" } })).frontend.request_headers, { "tenant-id": "2" });
    assert.throws(() => loadArchitecture(write({ framework: "next", request_headers: { "bad name": "x" } })), /头名不合法/);
    assert.throws(() => loadArchitecture(write({ framework: "next", request_headers: { x: 1 } })), /必须是字符串/);
    assert.throws(() => loadArchitecture(write({ framework: "next", request_headers: ["x"] })), /对象/);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

const RUN112 = "/Users/waitforpro/source/baseline/output/collector-runs/_downstream-trial9/demo01-112-fw";
test("集成：Run-112 Spec + 启用前端的架构生成页面，页面不含采集到的数据行，缺口带 header 默认值说明", { skip: existsSync(RUN112) ? false : "缺少 Run-112 Spec 包" }, async () => {
  const { generate } = await import("../src/generate-run.mjs");
  const dir = mkdtempSync(join(tmpdir(), "fe-int-"));
  try {
    const archPath = join(dir, "arch.json");
    writeFileSync(
      archPath,
      JSON.stringify({
        $schema: "baseline/code-generator/architecture/v1",
        decided_by: "test",
        backend: { language: "typescript", framework: "next", api_style: "route-handlers" },
        database: { engine: "mysql", driver: "mysql2" },
        session: { user_id: { source: "request_header", header: "x-session-user-id" } },
        frontend: { framework: "next", route_path: "/contact" },
      }),
    );
    const { writer, implementationMap } = generate({ specRoot: RUN112, architecture: loadArchitecture(archPath), outDir: join(dir, "out") });
    assert.equal(implementationMap.frontend.generated, true, implementationMap.frontend.reason);
    assert.deepEqual(implementationMap.frontend.request_headers, { "tenant-id": "1" });
    assert.ok(writer.gaps.some((gap) => gap.id === "G3-frontend-header-default-tenant-id" && gap.blocking === false));
    const page = (await import("node:fs")).readFileSync(writer.absolute("project/src/app/contact/page.tsx"), "utf8");
    assert.ok(!/分页准备数据/.test(page), "不得出现采集到的样本行文案");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
