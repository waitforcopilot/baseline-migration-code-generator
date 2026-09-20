/**
 * 凭据脱敏与 JSON 小工具（三仓库兼容副本，同步来源 collector/src/lib/redact.mjs）。
 *
 * 迁移来源：/Users/waitforpro/source/ai-website-cloner-baseline
 *   scripts/spec-contract-utils.mjs（HEAD e36e4021058e5ec155d38d3652a90ce066b1a9df）
 *   —— SENSITIVE_KEY_RE / redactValue / redactUrl / sha256 / readJson / writeJson
 * 迁移方式：原样迁移（函数体未改），只去掉了旧文件里与 Spec 契约、组件 Spec、
 *   runtime hash 相关的其余导出（那些属于第二/第三阶段职责）。
 * 许可：随旧仓库 MIT 许可一并保留。
 */

import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";

export const SENSITIVE_KEY_RE =
  /authorization|cookie|token|password|passwd|secret|api[_-]?key|session|csrf/i;

export function readJson(path) {
  return JSON.parse(readFileSync(path, "utf8"));
}

export function writeJson(path, value) {
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`);
}

export function sha256(value) {
  return createHash("sha256").update(String(value)).digest("hex");
}

export function sha256Buffer(buffer) {
  return createHash("sha256").update(buffer).digest("hex");
}

export function redactValue(value, key = "") {
  if (SENSITIVE_KEY_RE.test(key)) return "[REDACTED]";
  if (Array.isArray(value)) return value.map((item) => redactValue(item));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([childKey, childValue]) => [
        childKey,
        redactValue(childValue, childKey),
      ]),
    );
  }
  return value;
}

export function redactUrl(rawUrl) {
  const parsed = new URL(rawUrl);
  for (const [name] of parsed.searchParams) {
    if (SENSITIVE_KEY_RE.test(name)) parsed.searchParams.set(name, "[REDACTED]");
  }
  return parsed.toString();
}
