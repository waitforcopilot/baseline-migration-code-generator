/**
 * 生成工程的实际验证（G5）。
 *
 * 迁移来源（HEAD e36e4021058e5ec155d38d3652a90ce066b1a9df）：
 *   - scripts/verify-generated-backend-with-server.mjs：起真服务、打真请求、比对真响应。
 *   - scripts/check-no-hardcoded-db-rows.mjs 的核心断言：**改数据库里的行，响应必须跟着变** ——
 *     这是区分"真查库"和"硬编码/假数据"的唯一有效判据，HTTP 200 或 build 通过都不算。
 *   - scripts/assert-generated-backend-no-api-proxy.mjs：生成工程不得通过反向代理把请求
 *     转回原站冒充独立后端。
 * 未迁入：旧 Run 目录遍历、readiness 回写、跨阶段状态机。
 * 许可：随旧仓库 MIT 许可一并保留。
 *
 * ---- 独立审计 F-2 / F-3 的修复 ----
 * F-2：本模块过去只**记录**结果，不判成败；安装/构建失败、响应 500、活性不变、
 *      撤销不恢复都不会变成阻断。现在每一项都产生显式 `verdict`，
 *      并由 `summarizeValidation()` 汇总成 passed / failed / not_run，
 *      调用方必须把 failed 传播成阻断缺口与非零退出。
 * F-3：mutation 一旦执行成功，撤销就进入 `finally` 保护范围 —— 中间任何一步
 *      抛错、超时都必须尝试撤销，并把撤销结果（含撤销失败）如实记录。
 */

import { spawn, spawnSync } from "node:child_process";
import { buildComponentTree } from "../adapters/nextjs-mysql/emit-page.mjs";
import { existsSync, readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";

function run(command, args, options = {}) {
  const started = Date.now();
  const result = spawnSync(command, args, { encoding: "utf8", ...options });
  return {
    command: `${command} ${args.join(" ")}`,
    exit_code: result.status,
    signal: result.signal ?? null,
    duration_ms: Date.now() - started,
    verdict: result.status === 0 ? "passed" : "failed",
    stdout_tail: (result.stdout ?? "").split("\n").slice(-40).join("\n"),
    stderr_tail: (result.stderr ?? "").split("\n").slice(-40).join("\n"),
  };
}

/** 静态检查：生成工程不得含反向代理/重写到外部源站。 */
export function assertNoApiProxy(projectDir) {
  const findings = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const path = join(dir, name);
      if (name === "node_modules" || name === ".next") continue;
      if (statSync(path).isDirectory()) {
        walk(path);
        continue;
      }
      if (!/\.(ts|tsx|js|mjs|json)$/.test(name)) continue;
      const text = readFileSync(path, "utf8");
      for (const pattern of [/\brewrites\s*\(/, /\bhttp-proxy\b/, /\bcreateProxyMiddleware\b/]) {
        if (pattern.test(text)) findings.push({ file: path.slice(projectDir.length + 1), pattern: String(pattern) });
      }
    }
  };
  walk(projectDir);
  return { passed: findings.length === 0, verdict: findings.length === 0 ? "passed" : "failed", findings };
}

export function installAndBuild({ projectDir, packageManager = "npm" }) {
  const install = run(packageManager, ["install", "--no-audit", "--no-fund"], { cwd: projectDir, timeout: 600_000 });
  if (install.exit_code !== 0) {
    return { install, typecheck: null, build: null, verdict: "failed", failed_step: "install" };
  }
  const typecheck = run(packageManager, ["run", "typecheck"], { cwd: projectDir, timeout: 600_000 });
  const build = run(packageManager, ["run", "build"], { cwd: projectDir, timeout: 900_000 });
  const failedStep = typecheck.exit_code !== 0 ? "typecheck" : build.exit_code !== 0 ? "build" : null;
  return { install, typecheck, build, verdict: failedStep === null ? "passed" : "failed", failed_step: failedStep };
}

async function waitForServer(url, timeoutMs = 60_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const response = await fetch(url, { signal: AbortSignal.timeout(2000) });
      if (response.status < 500) return true;
    } catch {
      // 还没起来
    }
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
  }
  return false;
}

/** JSON 的"形状"：只保留键结构与标量类型，不看具体值。 */
export function jsonShape(value) {
  if (value === null) return "null";
  if (Array.isArray(value)) return value.length === 0 ? "[]" : `[${jsonShape(value[0])}]`;
  if (typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${key}:${jsonShape(value[key])}`).join(",")}}`;
  }
  return typeof value;
}

/**
 * 逐条验收用例断言（F-2）。
 * - HTTP 状态必须等于用例里的 `expected.status`。
 * - 响应形状必须与 Spec 携带的成功样本形状一致（不比具体值 —— 测试库数据可以不同，
 *   但字段结构不能变）。
 * - 用例标了 `generatable: false` 却还被请求，直接判失败：那说明生成器绕过了 readiness。
 */
function assertCase(testCase, record, sample) {
  const problems = [];
  if (record.error) {
    problems.push(`请求失败：${record.error}`);
    return { verdict: "failed", problems };
  }
  const expectedStatus = testCase.expected?.status ?? null;
  if (expectedStatus !== null && record.status !== expectedStatus) {
    problems.push(`HTTP 状态 ${record.status} ≠ 预期 ${expectedStatus}`);
  }
  if (testCase.generatable === false) {
    problems.push("该用例在 Spec 里标记为不可生成，不应该有可用实现");
  }
  if (sample) {
    const expectedShape = jsonShape(sample);
    const actualShape = jsonShape(record.body);
    if (expectedShape !== actualShape) {
      problems.push(`响应形状与 Spec 样本不一致：\n    预期 ${expectedShape}\n    实际 ${actualShape}`);
    }
  } else if (testCase.expected?.kind !== "unproven") {
    problems.push("用例声明有样本预期，但 Spec 包里没有可读的样本");
  }
  return { verdict: problems.length === 0 ? "passed" : "failed", problems };
}

/**
 * 负向断言（F-1 的回归）：被拒绝的 / 从未观察过的请求形态必须拿到非 2xx，
 * 并且**不能**返回业务数据。
 */
async function assertRefusedShapes({ base, refusedShapes }) {
  const results = [];
  for (const shape of refusedShapes) {
    const url = `${base}${shape.path}${shape.query ? `?${shape.query}` : ""}`;
    try {
      // 守卫在任何 SQL 之前返回，所以用原方法探测是安全的：被拒绝的形态不会落库。
      // GET/HEAD/OPTIONS 不能带请求体（fetch 会直接抛 TypeError，被误记成“请求异常”）；其它方法保持原探测方式。
      const hasBody = shape.method && !/^(GET|HEAD|OPTIONS)$/i.test(shape.method);
      const response = await fetch(url, {
        method: shape.method ?? "GET",
        headers: hasBody ? { "content-type": "application/json" } : undefined,
        body: hasBody ? "{}" : undefined,
        signal: AbortSignal.timeout(20_000),
      });
      const text = await response.text();
      let body = null;
      try {
        body = JSON.parse(text);
      } catch {
        body = null;
      }
      const returnedData = body !== null && Object.prototype.hasOwnProperty.call(body, "data") && body.data !== null;
      const problems = [];
      if (response.status >= 200 && response.status < 300) problems.push(`返回了 ${response.status}，被拒绝的形态不应该成功`);
      if (returnedData) problems.push("响应里带了 data 字段 —— 被拒绝的形态不应该产出业务数据");
      results.push({
        label: shape.label,
        url,
        status: response.status,
        body_head: text.slice(0, 300),
        verdict: problems.length === 0 ? "passed" : "failed",
        problems,
      });
    } catch (error) {
      results.push({ label: shape.label, url, error: String(error?.message ?? error), verdict: "failed", problems: ["请求异常"] });
    }
  }
  return results;
}

/**
 * 前端渲染检查（G3/G5）—— 在**真浏览器**里验证。
 *
 * 为什么必须用浏览器：页面是客户端取数渲染的，数据行根本不在 SSR HTML 里。
 * 只看 HTML 字符串能证明的仅有静态外壳；"表格里真的渲染出了数据库里的行"
 * 这句话，只有把页面跑起来、等它取完数、再读 DOM 才能证明。
 *
 * 断言：
 *   1. Spec 里每一条**静态外壳原文**逐字出现（重复行里的内容不在此列 ——
 *      那是数据，生成器对未证明的部分是故意不生成的）；
 *   2. 渲染出的数据行数 === 同一接口返回的 list 长度；
 *   3. 每个被证明的字段，第一行渲染出的文本 === 接口返回的对应值；
 *   4. 未证明来源的列渲染为显式空单元格（缺口必须可见，不能被悄悄抹掉）；
 *   5. 页面没有渲染出错误块。
 *
 * 浏览器不可用时返回 not_run 并写明原因 —— 不伪装通过。
 */
/** 分页接口把行放在 data.list，非分页的列表接口（如树表）直接把 data 当数组；两种形态都返回行数，其它返回 null。 */
export function responseRowCount(body) {
  if (Array.isArray(body?.data?.list)) return body.data.list.length;
  if (Array.isArray(body?.data)) return body.data.length;
  return null;
}

/**
 * 功能性页面（frontend.mode = functional）的渲染检查：真浏览器打开页面，行数与接口一致、
 * 声明的控件都在、没有错误块和控制台报错。写交互由端到端脚本在副本库上另验，这里只读。
 */
async function verifyFunctionalPage({ base, routePath, frontend, dataEndpoint }) {
  const url = `${base}${routePath}`;
  let chromium;
  try {
    ({ chromium } = await import("playwright"));
  } catch (error) {
    return { url, verdict: "not_run", problems: [], note: `playwright 不可解析，未执行功能性页面检查：${String(error?.message ?? error)}` };
  }
  let browser = null;
  try {
    browser = await chromium.launch({ headless: true });
  } catch (error) {
    return { url, verdict: "not_run", problems: [], note: `chromium 无法启动，未执行功能性页面检查：${String(error?.message ?? error)}` };
  }
  try {
    const page = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage();
    const consoleErrors = [];
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    await page.goto(url, { waitUntil: "networkidle" });
    await page.waitForSelector("[data-row]", { timeout: 15_000 }).catch(() => {});
    const rendered = await page.evaluate((controls) => ({
      rows: document.querySelectorAll("[data-row]").length,
      error: document.querySelector("[data-testid=message]")?.textContent ?? null,
      present: Object.fromEntries(controls.map((name) => [name, document.querySelectorAll(`[data-testid="${name}"]`).length])),
    }), (frontend.controls ?? []).filter((name) => !["create-submit", "edit-submit"].includes(name)));
    const expected = await fetch(`${base}${dataEndpoint}`, { headers: frontend.request_headers ?? {}, signal: AbortSignal.timeout(20_000) }).then((response) => response.json()).catch(() => null);
    const expectedRows = responseRowCount(expected);
    const problems = [];
    if (rendered.error) problems.push(`页面显示错误：${rendered.error}`);
    for (const message of consoleErrors) problems.push(`浏览器控制台报错：${message}`);
    if (expectedRows === null) problems.push("取不到用于比对的接口响应，无法验证行渲染");
    else if (rendered.rows !== expectedRows) problems.push(`渲染出 ${rendered.rows} 行，接口返回 ${expectedRows} 行`);
    const rowControls = new Set(["edit", "delete"]);
    for (const [name, count] of Object.entries(rendered.present)) {
      if (count === 0 && !(rowControls.has(name) && rendered.rows === 0)) problems.push(`声明的控件 ${name} 没有渲染出来`);
    }
    return {
      url,
      data_endpoint: dataEndpoint,
      mode: "functional",
      rendered_rows: rendered.rows,
      expected_rows: expectedRows,
      controls_present: rendered.present,
      console_errors: consoleErrors,
      verdict: problems.length === 0 ? "passed" : "failed",
      problems,
      coverage_note: "功能性页面的只读渲染检查：行数、声明的控件、无错误块。点击后的读写交互不在本检查范围内，由副本库上的端到端脚本验证。",
    };
  } catch (error) {
    return { url, verdict: "failed", problems: [`功能性页面检查异常：${String(error?.message ?? error)}`] };
  } finally {
    await browser.close().catch(() => {});
  }
}

async function verifyFrontendRender({ base, routePath, componentsSpec, frontend, dataEndpoint }) {
  const url = `${base}${routePath}`;
  let chromium;
  try {
    ({ chromium } = await import("playwright"));
  } catch (error) {
    return {
      url,
      verdict: "not_run",
      problems: [],
      note: `playwright 不可解析，未执行前端渲染检查：${String(error?.message ?? error)}`,
    };
  }

  let browser = null;
  try {
    browser = await chromium.launch({ headless: true });
  } catch (error) {
    return {
      url,
      verdict: "not_run",
      problems: [],
      note: `chromium 无法启动，未执行前端渲染检查：${String(error?.message ?? error)}`,
    };
  }

  try {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    const consoleErrors = [];
    page.on("console", (message) => {
      if (message.type() === "error") consoleErrors.push(message.text());
    });
    await page.goto(url, { waitUntil: "networkidle" });
    // 等数据行出现；没有行也要继续，好让断言给出真实结论而不是超时报错。
    await page.waitForSelector("[data-row]", { timeout: 15_000 }).catch(() => {});

    const rendered = await page.evaluate(() => {
      const rows = [...document.querySelectorAll("[data-row]")];
      return {
        body_text: String(document.body?.innerText ?? ""),
        row_count: rows.length,
        first_row: rows[0]
          ? [...rows[0].querySelectorAll("[data-field]")].map((cell) => ({
              field: cell.getAttribute("data-field"),
              text: String(cell.textContent ?? ""),
            }))
          : [],
        unprovable_cells: document.querySelectorAll("[data-field-unprovable]").length,
        error_text: document.querySelector("[data-error]")?.textContent ?? null,
      };
    });

    // 比对用的接口请求必须与页面自己发出的请求一致（同样的 header 绑定默认值），否则被头守卫 400 拒绝就“取不到响应”。
    const expected = await fetch(`${base}${dataEndpoint}`, { headers: frontend?.request_headers ?? {}, signal: AbortSignal.timeout(20_000) })
      .then((response) => response.json())
      .catch(() => null);
    const expectedList = Array.isArray(expected?.data?.list) ? expected.data.list : null;

    const problems = [];
    if (rendered.error_text && rendered.error_text.trim()) problems.push(`页面渲染出错误块：${rendered.error_text.trim()}`);
    for (const message of consoleErrors) problems.push(`浏览器控制台报错：${message}`);

    // 1. 静态外壳原文（排除重复行内容）
    const staticTexts = [];
    // 重复区域内部被采集到的行子区域（每个 <tr> 一个区域）的文案是样本数据，不是静态外壳：
    // 页面不允许把它们写死（数据行只来自接口响应），所以这里也不能要求页面上有这些文案。
    const tree = buildComponentTree(componentsSpec.components ?? []);
    const rowRegionIds = new Set();
    for (const component of componentsSpec.components ?? []) {
      if (!component.repeating_structure?.is_repeating) continue;
      const stack = [...(tree.childrenOf.get(component.component_id) ?? [])];
      while (stack.length > 0) {
        const next = stack.pop();
        rowRegionIds.add(next.component_id);
        stack.push(...(tree.childrenOf.get(next.component_id) ?? []));
      }
    }
    for (const component of componentsSpec.components ?? []) {
      if (!component.is_dom_container) continue;
      if (rowRegionIds.has(component.component_id)) continue;
      if (component.repeating_structure?.is_repeating) {
        // 重复区域里只有表头是静态外壳；行内容是数据。
        continue;
      }
      for (const label of component.labels ?? []) {
        if (label.data_binding?.bound) continue;
        const text = String(label.text ?? "").trim();
        if (text.length === 0 || text === "—") continue;
        staticTexts.push(text);
      }
    }
    const missingTexts = [...new Set(staticTexts)].filter((text) => !rendered.body_text.includes(text));
    if (missingTexts.length > 0) {
      problems.push(`页面上缺少 ${missingTexts.length} 条 Spec 记录的静态原文：${missingTexts.slice(0, 8).join(" / ")}`);
    }

    // 2. 行数与接口一致
    if (expectedList === null) {
      problems.push("取不到用于比对的接口响应，无法验证行渲染");
    } else if (rendered.row_count !== expectedList.length) {
      problems.push(`渲染出 ${rendered.row_count} 行，接口返回 ${expectedList.length} 行`);
    }

    // 3. 第一行每个已证明字段的值与接口一致
    const fieldMismatches = [];
    if (expectedList && expectedList.length > 0) {
      for (const cell of rendered.first_row) {
        const expectedValue = String(expectedList[0][cell.field] ?? "");
        if (cell.text !== expectedValue) {
          fieldMismatches.push(`${cell.field}: 页面「${cell.text}」≠ 接口「${expectedValue}」`);
        }
      }
      const renderedFields = new Set(rendered.first_row.map((cell) => cell.field));
      const boundFields = new Set();
      for (const component of componentsSpec.components ?? []) {
        // 只要求页面驱动操作自己的重复结构的字段；别的操作（例如侧边栏菜单来自另一个接口）的字段
        // 不在这个页面的取数响应里，页面也没有生成那个操作。
        if (frontend?.driving_operation && component.repeating_structure?.operation_id !== frontend.driving_operation) continue;
        for (const field of component.repeating_structure?.fields ?? []) boundFields.add(field.field);
      }
      const notRendered = [...boundFields].filter((field) => !renderedFields.has(field));
      if (notRendered.length > 0) problems.push(`已证明的字段没有渲染出来：${notRendered.join(", ")}`);
    }
    if (fieldMismatches.length > 0) problems.push(`字段值与接口不一致：${fieldMismatches.join("；")}`);

    // 4. 未证明的列必须以显式空单元格出现
    const unprovableColumns = (frontend?.deviations ?? []).filter((entry) => entry.kind === "column_without_provable_field");
    if (unprovableColumns.length > 0 && rendered.unprovable_cells === 0) {
      problems.push("Spec 记录了无法证明来源的列，但页面上没有显式空列标记 —— 缺口被藏起来了");
    }

    return {
      url,
      data_endpoint: dataEndpoint,
      static_texts_checked: new Set(staticTexts).size,
      missing_texts: missingTexts,
      rendered_rows: rendered.row_count,
      expected_rows: expectedList?.length ?? null,
      first_row_fields: rendered.first_row,
      unprovable_cells_rendered: rendered.unprovable_cells,
      console_errors: consoleErrors,
      verdict: problems.length === 0 ? "passed" : "failed",
      problems,
      coverage_note:
        "真浏览器 DOM 级检查：静态原文、行数、首行字段值、未证明列的显式留空。" +
        "**像素级视觉比对仍未自动化**，不在本检查覆盖范围内。",
    };
  } catch (error) {
    return { url, verdict: "failed", problems: [`前端渲染检查异常：${String(error?.message ?? error)}`] };
  } finally {
    await browser.close().catch(() => {});
  }
}

const METHOD_RANK = { GET: 0, HEAD: 0, OPTIONS: 0, POST: 1, PUT: 2, PATCH: 2, DELETE: 3 };

/**
 * 验收用例的执行顺序：只读 → create(POST) → update(PUT/PATCH) → delete(DELETE)，同类保持原相对顺序（稳定）。
 * 用例都打在同一张库上；Spec 文件顺序里 delete 可能排在依赖同一行的 get/update 之前，
 * 软删之后那行对读/改就是“不存在”（路由对此返回 501，是设计内的策略），
 * 不能把顺序造成的 501 记成验收失败。路由的 501 策略不因此放宽。
 */
export function orderCasesForVerification(cases) {
  const rank = (testCase) => METHOD_RANK[String(testCase.input?.method ?? "GET").toUpperCase()] ?? 1;
  return cases.map((testCase, index) => ({ testCase, index })).sort((a, b) => rank(a.testCase) - rank(b.testCase) || a.index - b.index).map(({ testCase }) => testCase);
}

/**
 * 起真服务，按验收用例打真请求，跑负向断言，并做「改数据 → 响应跟着变」的活性检查。
 */
export async function verifyAgainstDatabase({
  projectDir,
  port,
  env,
  cases,
  samplesByCase = new Map(),
  refusedShapes = [],
  packageManager = "npm",
  mutateFixture = null,
  beforeWriteCase = null,
  afterWriteCase = null,
  livenessPaths = [],
  allowWriteCases = false,
  frontend = null,
  componentsSpec = null,
}) {
  const results = { server: null, requests: [], refused_shape_checks: [], liveness: null, frontend_render: null };
  cases = orderCasesForVerification(cases);
  const server = spawn(packageManager, ["run", "start", "--", "--port", String(port)], {
    cwd: projectDir,
    env: { ...process.env, ...env, PORT: String(port) },
    stdio: ["ignore", "pipe", "pipe"],
  });
  const serverLog = [];
  server.stdout.on("data", (chunk) => serverLog.push(String(chunk)));
  server.stderr.on("data", (chunk) => serverLog.push(String(chunk)));

  try {
    const base = `http://127.0.0.1:${port}`;
    const up = await waitForServer(`${base}/`, 90_000);
    results.server = {
      started: up,
      port,
      verdict: up ? "passed" : "failed",
      log_tail: serverLog.join("").split("\n").slice(-40).join("\n"),
    };
    if (!up) return results;

    for (const testCase of cases) {
      const target = new URL(testCase.input.url);
      const url = `${base}${target.pathname}${target.search}`;
      const isWrite = !/^(GET|HEAD|OPTIONS)$/i.test(testCase.input.method ?? "GET");
      // 写用例会**真的**往测试库里写数据。默认不跑 —— 必须由调用方显式开启，
      // 并自己负责清理。默认跳过时如实记为 not_run，不算通过也不算失败。
      if (isWrite && !allowWriteCases) {
        results.requests.push({
          case_id: testCase.case_id,
          url,
          verdict: "not_run",
          skipped_reason:
            "写用例默认不执行：它会在目标数据库里真实创建/修改数据。" +
            "需要时用 --allow-write-verification 显式开启，并自行清理。",
        });
        continue;
      }
      let record;
      if (isWrite && beforeWriteCase) {
        try {
          await beforeWriteCase(testCase);
        } catch (error) {
          results.requests.push({ case_id: testCase.case_id, url, verdict: "failed", write_case: true, problems: [`write-case-hook(before) failed: ${String(error?.message ?? error).slice(0, 300)}`] });
          continue;
        }
      }
      try {
        const headers = Object.fromEntries((testCase.input.headers ?? []).map((header) => [header.name, header.value]));
        const hasBody = testCase.input.body !== null && testCase.input.body !== undefined;
        if (hasBody && !Object.keys(headers).some((name) => name.toLowerCase() === "content-type")) {
          headers["content-type"] = "application/json";
        }
        const response = await fetch(url, {
          method: testCase.input.method,
          headers,
          body: hasBody ? JSON.stringify(testCase.input.body) : undefined,
          signal: AbortSignal.timeout(20_000),
        });
        const text = await response.text();
        let body = null;
        try {
          body = JSON.parse(text);
        } catch {
          body = null;
        }
        record = { case_id: testCase.case_id, url, status: response.status, body, body_text_head: text.slice(0, 400) };
      } catch (error) {
        record = { case_id: testCase.case_id, url, error: String(error?.message ?? error) };
      }
      const assertion = assertCase(testCase, record, samplesByCase.get(testCase.case_id) ?? null);
      results.requests.push({ ...record, write_case: isWrite, ...assertion });
      // 写用例各自打在同一张库上：create 留下的行会让随后录制的 update 撞上唯一键（501）。
      // 调用方给钩子（--write-case-hook）时，每个写用例前后各调用一次（VERIFY_PHASE=before/after），由调用方摆好/清理该用例需要的库状态（如 create 前让唯一键空闲、update 前让目标行在）；钩子失败按验证失败记，不吞。
      if (isWrite && afterWriteCase) {
        try {
          await afterWriteCase(testCase, record);
        } catch (error) {
          results.requests[results.requests.length - 1].problems = [...(assertion.problems ?? []), `write-case-hook(after) failed: ${String(error?.message ?? error).slice(0, 300)}`];
          results.requests[results.requests.length - 1].verdict = "failed";
        }
      }
    }

    results.refused_shape_checks = await assertRefusedShapes({ base, refusedShapes });

    if (frontend?.generated && frontend.mode === "functional") {
      results.frontend_render = await verifyFunctionalPage({ base, routePath: frontend.route_path, frontend, dataEndpoint: frontend.data_endpoint });
    } else if (frontend?.generated && componentsSpec) {
      results.frontend_render = await verifyFrontendRender({
        base,
        routePath: frontend.route_path,
        componentsSpec,
        frontend,
        dataEndpoint: frontend.data_endpoint,
      });
    }

    if (mutateFixture) {
      // 活性探针必须是**读**用例：写接口的响应（例如新建主键）不会因为
      // 改了某一行的内容而变化，拿它做探针只会得到一个假的"未变化"结论。
      // 还必须在**此刻**仍能给出有效业务响应：前面的写用例可能已经把某个读用例的目标行删掉（软删后读返回 501），
      // 这样的读用例拿不到有效基线，不能当探针；逐个试探，取第一个当前基线有效的。
      const readCandidates = cases.filter(
        (testCase) =>
          /^(GET|HEAD)$/i.test(testCase.input.method ?? "GET") &&
          results.requests.find((r) => r.case_id === testCase.case_id)?.verdict === "passed",
      );
      // 全都没有有效基线时仍用第一个候选：runLivenessCheck 会以「基线无效」判失败（不改库），而不是悄悄变成未执行。
      const probe = (await pickLivenessProbe({ base, cases: readCandidates, businessPaths: livenessPaths })) ?? readCandidates[0] ?? null;
      if (!probe) {
        results.liveness = {
          performed: false,
          verdict: "not_run",
          note:
            "没有可用作活性探针的**读**用例（写接口不能用来做活性探测）。" +
            "本次未证明响应来自实际查询。",
        };
      } else {
        const target = new URL(probe.input.url);
        const url = `${base}${target.pathname}${target.search}`;
        // 探针必须带上验收用例声明的请求头（例如 Spec 要求的 header 绑定），否则会被路由的头守卫拒绝。
        const probeHeaders = Object.fromEntries((probe.input.headers ?? []).map((header) => [header.name, header.value]));
        const liveness = await runLivenessCheck({ url, probeCaseId: probe.case_id, mutateFixture, businessPaths: livenessPaths, headers: probeHeaders });
        results.liveness = liveness;
      }
    } else {
      results.liveness = {
        performed: false,
        verdict: "not_run",
        note:
          "未提供可逆的测试库改动命令（--liveness-mutate / --liveness-undo），未执行活性检查。" +
          "没有这一步，build 通过与 HTTP 200 都不足以证明后端真的在查库。",
      };
    }
  } finally {
    server.kill("SIGTERM");
    await new Promise((resolvePromise) => setTimeout(resolvePromise, 500));
    if (!server.killed) server.kill("SIGKILL");
  }
  return results;
}

/**
 * 在候选读用例里挑活性探针：当前响应必须是有效业务响应，且（若声明了业务路径）这些路径都存在。
 * 没有声明业务路径时只看响应有效性（后续 runLivenessCheck 会因缺路径而不改库）。
 * 没有任何候选满足时返回 null。
 */
export async function pickLivenessProbe({ base, cases, businessPaths = [] }) {
  for (const candidate of cases) {
    const target = new URL(candidate.input.url);
    const headers = Object.fromEntries((candidate.input.headers ?? []).map((header) => [header.name, header.value]));
    try {
      const response = await probeFetch(`${base}${target.pathname}${target.search}`, headers);
      if (checkProbeResponse(response, "候选").length > 0) continue;
      if (businessPaths.length > 0 && missingPaths(response.json, businessPaths).length > 0) continue;
      return candidate;
    } catch {
      // 候选请求本身失败：换下一个
    }
  }
  return null;
}

const PROBE_TIMEOUT_MS = 20_000;

async function probeFetch(url, headers = {}) {
  const response = await fetch(url, { headers, signal: AbortSignal.timeout(PROBE_TIMEOUT_MS) });
  const text = await response.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {
    json = null;
  }
  return { status: response.status, ok: response.ok, text, json };
}

/** 活性探针的响应必须是 2xx 的 JSON 业务响应，而不是错误页/错误信封。 */
function checkProbeResponse(response, label) {
  const problems = [];
  if (!response.ok) problems.push(`${label}响应为 HTTP ${response.status}，不是有效业务响应`);
  else if (response.json === null || typeof response.json !== "object") problems.push(`${label}响应不是 JSON 对象/数组`);
  else if (
    !Array.isArray(response.json) &&
    (response.json.success === false || (response.json.error !== undefined && response.json.error !== null))
  ) {
    problems.push(`${label}响应是错误信封`);
  }
  return problems;
}

/** 按声明的业务路径（如 "data.list"）取值；路径不存在返回 { found:false }。 */
function readBusinessPaths(json, paths) {
  const out = {};
  for (const path of paths) {
    let current = json;
    let found = true;
    for (const key of path.split(".")) {
      if (current !== null && typeof current === "object" && key in current) current = current[key];
      else {
        found = false;
        break;
      }
    }
    out[path] = found ? { found: true, value: current } : { found: false };
  }
  return out;
}

const businessSnapshot = (json, paths) => JSON.stringify(readBusinessPaths(json, paths));
const missingPaths = (json, paths) =>
  Object.entries(readBusinessPaths(json, paths)).filter(([, entry]) => !entry.found).map(([path]) => path);

/**
 * 活性检查（R2-02/R2-03）：改动测试库 → 读探针 → 撤销 → 读回。
 * 导出以便用故障注入直接测试。`mutateFixture` 为 { mutate, undo } 或返回 undo 的函数。
 */
export async function runLivenessCheck({ url, probeCaseId, mutateFixture, businessPaths = [], headers = {} }) {
  // A-01：不靠字段名黑名单猜「哪些变化算业务变化」——必须显式声明受改动影响的业务路径，
  // 只比较这些路径的值；元数据（updatedAt 等）变化不会被当成业务变化。
  // 没声明就不改动数据库：无法断言的改动没有意义，还会留下残留风险。
  if (!Array.isArray(businessPaths) || businessPaths.length === 0) {
    return {
      performed: false,
      verdict: "not_run",
      probe_case_id: probeCaseId,
      problems: [],
      note: "未声明受改动影响的业务路径（--liveness-path，如 data.list），未执行活性检查，也未改动测试库。",
    };
  }
  const liveness = { performed: true, probe_case_id: probeCaseId };
  const problems = [];
  // 兼容两种形态：{ mutate, undo }（推荐：撤销动作在改动开始前就已确定），
  // 或返回 undo 的函数（旧形态，改动本身抛错时无法撤销）。
  const plan =
    typeof mutateFixture === "function"
      ? { mutate: mutateFixture, undo: null }
      : { mutate: mutateFixture.mutate, undo: mutateFixture.undo };
  let undo = plan.undo;
  let mutationStarted = false;
  let before = null;
  let after = null;
  try {
    before = await probeFetch(url, headers);
    liveness.before_head = before.text.slice(0, 300);
    const beforeProblems = checkProbeResponse(before, "改动前");
    problems.push(...beforeProblems);
    if (beforeProblems.length === 0) {
      const absent = missingPaths(before.json, businessPaths);
      if (absent.length > 0) problems.push(`声明的业务路径在响应中不存在：${absent.join(", ")}`);
    }
    // B-01：基线无效（非 2xx/非 JSON/错误信封/声明路径缺失）时禁止写库：
    // 写前门禁，mutate 与 undo 都不会被调用。
    if (problems.length > 0) {
      liveness.mutation_skipped = true;
      throw new Error(`改动前基线无效，已跳过数据库改动：${problems.join("；")}`);
    }
    mutationStarted = true; // 命令可能部分生效后才抛错：从此刻起撤销必须尝试
    const returned = await plan.mutate();
    if (!undo && typeof returned === "function") undo = returned;
    after = await probeFetch(url, headers);
    liveness.after_head = after.text.slice(0, 300);
    liveness.after_status = after.status;
    const afterProblems = checkProbeResponse(after, "改动后");
    problems.push(...afterProblems);
    liveness.changed_after_mutation =
      afterProblems.length === 0 && beforeProblems.length === 0
        ? businessSnapshot(before.json, businessPaths) !== businessSnapshot(after.json, businessPaths)
        : null;
  } catch (error) {
    liveness.error = String(error?.message ?? error);
    liveness.changed_after_mutation = null;
  } finally {
    if (mutationStarted && undo) {
      try {
        await undo();
        liveness.undo_attempted = true;
        liveness.undo_succeeded = true;
      } catch (error) {
        liveness.undo_attempted = true;
        liveness.undo_succeeded = false;
        liveness.undo_error = String(error?.message ?? error);
      }
    } else {
      liveness.undo_attempted = false;
      liveness.undo_succeeded = null;
    }
  }
  if (mutationStarted && !undo) problems.push("改动已开始但没有撤销动作：测试库可能残留本次改动");
  if (liveness.undo_succeeded === true) {
    try {
      const restored = await probeFetch(url, headers);
      const restoredProblems = checkProbeResponse(restored, "撤销后");
      liveness.restored_after_undo =
        restoredProblems.length === 0 && before?.json !== undefined && before?.json !== null
          ? businessSnapshot(before.json, businessPaths) === businessSnapshot(restored.json, businessPaths)
          : null;
      problems.push(...restoredProblems);
    } catch (error) {
      liveness.restored_after_undo = null;
      liveness.restore_check_error = String(error?.message ?? error);
    }
  } else {
    liveness.restored_after_undo = null;
  }
  if (liveness.error) problems.push(`活性探测出错：${liveness.error}`);
  if (liveness.changed_after_mutation !== true) {
    problems.push("改动测试库的数据后业务响应没有变化 —— 无法证明该接口真的在查库（可能是硬编码或假数据）");
  }
  if (mutationStarted && liveness.undo_succeeded !== true) problems.push("撤销未成功：测试库可能残留本次改动");
  if (liveness.undo_succeeded === true && liveness.restored_after_undo !== true) problems.push("撤销后响应未恢复原值");
  liveness.verdict = problems.length === 0 ? "passed" : "failed";
  liveness.problems = problems;
  liveness.note =
    liveness.verdict === "passed"
      ? "改动测试库的数据后业务响应随之变化、撤销后恢复原值，证明响应来自实际查询，不是硬编码或假数据。"
      : problems.join("；");
  return liveness;
}

/**
 * 汇总成一个明确的验证判定（F-2）。
 * passed / failed / not_run 三态；调用方必须把 failed 传播成阻断缺口与非零退出。
 */
export function summarizeValidation(validation) {
  const checks = [];
  const push = (name, verdict, detail) => checks.push({ name, verdict: verdict ?? "not_run", detail: detail ?? null });

  push("no_api_proxy", validation.no_api_proxy?.verdict, validation.no_api_proxy?.findings);
  push("install", validation.build?.install?.verdict, validation.build?.install?.exit_code);
  push("typecheck", validation.build?.typecheck?.verdict, validation.build?.typecheck?.exit_code);
  push("build", validation.build?.build?.verdict, validation.build?.build?.exit_code);
  push("server_start", validation.runtime?.server?.verdict, validation.runtime?.server?.started);
  for (const request of validation.runtime?.requests ?? []) {
    push(`acceptance_case:${request.case_id}`, request.verdict, request.problems);
  }
  for (const check of validation.runtime?.refused_shape_checks ?? []) {
    push(`refused_shape:${check.label}`, check.verdict, check.problems);
  }
  push("frontend_render", validation.runtime?.frontend_render?.verdict, validation.runtime?.frontend_render?.problems);
  push("liveness", validation.runtime?.liveness?.verdict, validation.runtime?.liveness?.problems);

  const failed = checks.filter((check) => check.verdict === "failed");
  const runtimeChecks = checks.filter((check) => check.name !== "no_api_proxy");
  const ran = runtimeChecks.filter((check) => check.verdict !== "not_run");
  // R2-06：静态检查（no_api_proxy）通过不等于运行验收通过。必需的运行检查：
  // 安装/类型检查/构建、服务启动、至少一个已执行的验收用例、活性检查；
  // 前端渲染仅在生成了前端时必需（runtime.frontend_render 存在即视为适用）。
  const required = ["install", "typecheck", "build", "server_start", "liveness"];
  if (validation.runtime?.frontend_render) required.push("frontend_render");
  const missing = required.filter((name) => (checks.find((check) => check.name === name)?.verdict ?? "not_run") !== "passed");
  const acceptanceRan = checks.some((check) => check.name.startsWith("acceptance_case:") && check.verdict === "passed");
  if (!acceptanceRan) missing.push("acceptance_case");
  const staticVerdict = checks.find((check) => check.name === "no_api_proxy")?.verdict ?? "not_run";
  const verdict = failed.length > 0 ? "failed" : ran.length === 0 ? "not_run" : missing.length > 0 ? "partial" : "passed";
  return {
    verdict,
    static_verdict: staticVerdict,
    missing_required: verdict === "passed" ? [] : missing,
    checks,
    failed_checks: failed,
    note:
      verdict === "failed"
        ? "存在失败的验证项；该代码包不得标记为 complete。"
        : verdict === "not_run"
          ? "未执行任何运行时验证（仅静态检查不算运行验收）。未验证 ≠ 通过。"
          : verdict === "partial"
            ? `运行验收不完整，未通过/未执行的必需检查：${missing.join(", ")}。`
            : "所有必需的运行验收项均通过。",
  };
}

export function writeEnvFile(projectDir, env) {
  writeFileSync(
    join(projectDir, ".env.local"),
    `${Object.entries(env).map(([name, value]) => `${name}=${value}`).join("\n")}\n`,
  );
  return join(projectDir, ".env.local");
}

export function projectExists(projectDir) {
  return existsSync(join(projectDir, "package.json"));
}
