/**
 * Spec 包只读读取器。
 *
 * 规则（README G1/G6）：
 *   - 只读。生成完成后**不回写**输入 Spec 的任何 readiness 字段。
 *   - 校验 contract_version / package_type / 文件引用完整性；不支持就显式拒绝。
 *   - 必须遵守 `spec/spec-manifest.json` 的 `readiness.operations_must_be_refused`。
 *   - 不访问原站补证。
 */

import { createHash } from "node:crypto";
import { existsSync, readFileSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

import { PACKAGE_TYPES, readPackageManifest } from "../lib/package-shell.mjs";

export class SpecPackage {
  constructor(root) {
    this.root = resolve(root);
    this.manifest = readPackageManifest(this.root, PACKAGE_TYPES.SPEC);
    if (!this.has("spec/spec-manifest.json")) {
      throw new Error("spec package is missing spec/spec-manifest.json");
    }
    this.specManifest = this.readJson("spec/spec-manifest.json");
  }

  verifyFiles() {
    const problems = [];
    for (const file of this.manifest.files ?? []) {
      const path = join(this.root, file.path);
      if (file.path.startsWith("/") || file.path.includes("..")) {
        problems.push({ path: file.path, problem: "path escapes the package root" });
        continue;
      }
      if (!existsSync(path)) {
        problems.push({ path: file.path, problem: "missing" });
        continue;
      }
      if (typeof file.bytes === "number" && statSync(path).size !== file.bytes) {
        problems.push({ path: file.path, problem: "size mismatch" });
        continue;
      }
      if (typeof file.sha256 === "string") {
        const actual = createHash("sha256").update(readFileSync(path)).digest("hex");
        if (actual !== file.sha256) problems.push({ path: file.path, problem: "sha256 mismatch" });
      }
    }
    return problems;
  }

  has(relativePath) {
    return existsSync(join(this.root, relativePath));
  }

  readText(relativePath) {
    return readFileSync(join(this.root, relativePath), "utf8");
  }

  readJson(relativePath) {
    return JSON.parse(this.readText(relativePath));
  }

  get apiOperations() {
    return this.has("spec/api-operations.json") ? this.readJson("spec/api-operations.json").operations ?? [] : [];
  }

  get databaseOperations() {
    return this.has("spec/database-operations.json") ? this.readJson("spec/database-operations.json").operations ?? [] : [];
  }

  get databaseSchema() {
    return this.has("spec/database-schema.json") ? this.readJson("spec/database-schema.json") : null;
  }

  get acceptanceCases() {
    return this.has("spec/acceptance-cases.json") ? this.readJson("spec/acceptance-cases.json").cases ?? [] : [];
  }

  /** Spec 明确要求必须拒绝生成的操作。生成器不得绕过。 */
  get mustRefuse() {
    return new Set(this.specManifest.readiness?.operations_must_be_refused ?? []);
  }

  get inheritedGaps() {
    return (this.manifest.gaps ?? []).map((gap) => ({
      ...gap,
      id: gap.id.startsWith("inherited:") ? gap.id : `inherited:${gap.id}`,
      inherited_from: { package_id: this.manifest.package_id, package_version: this.manifest.package_version },
    }));
  }

  get identity() {
    return {
      kind: "spec-package",
      package_id: this.manifest.package_id,
      package_version: this.manifest.package_version,
      contract_version: this.manifest.contract_version,
      status: this.manifest.status,
      created_at: this.manifest.created_at,
      producer: this.manifest.producer,
      read_from: this.root,
    };
  }
}
