/**
 * 架构输入（G1）。
 *
 * 这是**项目组的输入**，不是生成器的默认值。关键选择缺失或不受支持时显式拒绝，
 * 绝不静默回退到 Next.js 或任何其他默认栈（README G1/G2）。
 *
 * 架构输入是 JSON（templates/architecture.template.md 的机器可读对应物）。
 */

import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

export const ARCHITECTURE_SCHEMA = "baseline/code-generator/architecture/v1";

/**
 * 已实现的适配器。这是**事实清单**：不在这里的技术栈就是未实现，
 * 不允许因为"看起来差不多"而复用某个适配器。
 */
export const ADAPTERS = Object.freeze({
  "nextjs-route-handlers+mysql": {
    id: "nextjs-route-handlers+mysql",
    backend: { language: "typescript", framework: "next", api_style: "route-handlers" },
    database: { engine: "mysql", driver: "mysql2" },
    frontend_supported: true,
    frontend: { language: "typescript", framework: "next" },
    note:
      "后端：迁移自旧 scripts/generate-backend-from-spec.mjs 的 Next.js Route Handlers + mysql2 生成能力。" +
      "前端：从组件/行为 Spec 生成 Next.js 客户端页面 —— 结构来自实测矩形包含关系，" +
      "样式只写实测计算样式，文案按证据决定是数据渲染还是逐字渲染，" +
      "交互只接实际观察到的行为。语义命名仍是 Spec 侧的 AGENT_TODO。",
  },
});

function fail(message) {
  throw new Error(`architecture input: ${message}`);
}

function requireString(value, label) {
  if (typeof value !== "string" || value.trim().length === 0) fail(`${label} is required`);
  return value.trim();
}

function normalizeListLimits(value) {
  if (value === undefined || value === null) return null;
  const max = value.max_elements;
  if (!Number.isInteger(max) || max < 1) fail("list_limits.max_elements 必须是正整数");
  return { max_elements: max };
}

function normalizeFrontendMode(value) {
  if (value === undefined || value === null) return "visual";
  if (value !== "visual" && value !== "functional") fail(`frontend.mode 只支持 "visual" 或 "functional"，收到 ${JSON.stringify(value)}`);
  return value;
}

function normalizeRequestHeaders(value) {
  if (value === undefined || value === null) return {};
  if (typeof value !== "object" || Array.isArray(value)) fail("frontend.request_headers 必须是 { 头名: 值 } 对象");
  const out = {};
  for (const [name, headerValue] of Object.entries(value)) {
    if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(name)) fail(`frontend.request_headers 里的头名不合法：${JSON.stringify(name)}`);
    if (typeof headerValue !== "string") fail(`frontend.request_headers.${name} 必须是字符串`);
    out[name.toLowerCase()] = headerValue;
  }
  return out;
}

export function loadArchitecture(path) {
  const absolute = resolve(path);
  if (!existsSync(absolute)) fail(`no such architecture file: ${absolute}`);
  let raw;
  try {
    raw = JSON.parse(readFileSync(absolute, "utf8"));
  } catch (error) {
    fail(`architecture file is not valid JSON: ${error.message}`);
  }
  if (raw.$schema !== ARCHITECTURE_SCHEMA) {
    fail(`unsupported $schema ${JSON.stringify(raw.$schema)}; expected ${ARCHITECTURE_SCHEMA}`);
  }

  const decidedBy = requireString(raw.decided_by, "decided_by");
  const backend = raw.backend ?? {};
  const database = raw.database ?? {};
  const frontend = raw.frontend ?? null;

  const backendLanguage = requireString(backend.language, "backend.language");
  const backendFramework = requireString(backend.framework, "backend.framework");
  const apiStyle = requireString(backend.api_style, "backend.api_style");
  const dbEngine = requireString(database.engine, "database.engine");
  const dbDriver = requireString(database.driver, "database.driver");

  const adapter = Object.values(ADAPTERS).find(
    (candidate) =>
      candidate.backend.language === backendLanguage.toLowerCase() &&
      candidate.backend.framework === backendFramework.toLowerCase() &&
      candidate.backend.api_style === apiStyle.toLowerCase() &&
      candidate.database.engine === dbEngine.toLowerCase() &&
      candidate.database.driver === dbDriver.toLowerCase(),
  );
  if (!adapter) {
    fail(
      `no implemented adapter for ${backendLanguage}/${backendFramework}/${apiStyle} + ${dbEngine}/${dbDriver}. ` +
        `Implemented adapters: ${Object.keys(ADAPTERS).join(", ")}. ` +
        "拒绝生成 —— 不会回退到其他技术栈。",
    );
  }

  if (frontend) {
    const framework = requireString(frontend.framework, "frontend.framework");
    if (!adapter.frontend_supported || framework.toLowerCase() !== adapter.frontend.framework) {
      fail(
        `frontend.framework ${JSON.stringify(framework)} 没有已实现的前端适配器；` +
          `${adapter.id} 只实现了 ${adapter.frontend?.framework ?? "无"}。拒绝生成 —— 不会用别的框架顶替。`,
      );
    }
  }

  // 会话来源（可选）：写操作里 `session` 来源的参数（如 updater = 会话用户 id）从哪里来。
  // 没有声明就是 null，凡绑定含 session 来源的操作会被拒绝（"架构未声明会话来源"）。
  let session = null;
  if (raw.session !== undefined && raw.session !== null) {
    const userId = raw.session.user_id;
    if (!userId || userId.source !== "request_header") {
      fail('session.user_id.source 目前只支持 "request_header"');
    }
    const header = requireString(userId.header, "session.user_id.header");
    if (!/^[A-Za-z0-9!#$%&'*+.^_`|~-]+$/.test(header)) fail(`session.user_id.header 不是合法的 HTTP 头名：${JSON.stringify(header)}`);
    session = { user_id: { source: "request_header", header } };
  }

  return {
    schema: ARCHITECTURE_SCHEMA,
    architecture_path: absolute,
    decided_by: decidedBy,
    decided_at: typeof raw.decided_at === "string" ? raw.decided_at : null,
    adapter_id: adapter.id,
    backend: { language: backendLanguage, framework: backendFramework, api_style: apiStyle },
    database: {
      engine: dbEngine,
      driver: dbDriver,
      // 连接参数是运行时配置，不进交付包；这里只记录**环境变量名**。
      env_var_names: {
        host: database.env?.host ?? "DATABASE_HOST",
        port: database.env?.port ?? "DATABASE_PORT",
        user: database.env?.user ?? "DATABASE_USER",
        password: database.env?.password ?? "DATABASE_PASSWORD",
        database: database.env?.database ?? "DATABASE_NAME",
      },
      migrations_allowed: database.migrations_allowed === true,
    },
    frontend: frontend
      ? {
          framework: requireString(frontend.framework, "frontend.framework"),
          route_path: typeof frontend.route_path === "string" ? frontend.route_path : "/",
          // 可选：页面取数请求头的覆盖值（name → value）。默认值取 Spec 观察到的 header 绑定值。
          request_headers: normalizeRequestHeaders(frontend.request_headers),
          // visual（默认，视觉组件 Spec 驱动）| functional（由已生成的后端操作直接派生 CRUD 页面）
          mode: normalizeFrontendMode(frontend.mode),
        }
      : null,
    session,
    // 可选：列表参数（comma_list_to_in_list）的元素个数上限，覆盖生成器的保守默认值。
    list_limits: normalizeListLimits(raw.list_limits),
    package_manager: typeof raw.package_manager === "string" ? raw.package_manager : "npm",
    notes: typeof raw.notes === "string" ? raw.notes : null,
  };
}

/** 进交付包的架构副本：不含任何秘密。 */
export function architectureForPackage(architecture) {
  const { architecture_path: _ignored, ...rest } = architecture;
  return { $schema: ARCHITECTURE_SCHEMA, ...rest };
}
