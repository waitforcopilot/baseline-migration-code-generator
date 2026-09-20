/**
 * 交接包外壳（manifest.json + HANDOFF.md + files/gaps 登记）。
 *
 * 这是三个仓库各自持有的兼容副本，不是共享源码依赖（AGENTS 禁止第四个共享项目、
 * 禁止跨仓库 import / 软链接）。contract_version 变更须三仓库同步。
 *
 * 身份/版本/目录思路参考旧 scripts/create-output-envelope.mjs、scripts/run-identity.mjs，
 * 但不迁移 Next.js 骨架复制、build-manifest、Phase2→5 状态机。
 */

import { execFileSync } from "node:child_process";
import {
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve, sep } from "node:path";

import { sha256Buffer, writeJson } from "./redact.mjs";

export const CONTRACT_VERSION = "1.0.0";
// 兼容副本同步来源：collector/src/lib/package-shell.mjs（同一 contract_version）。

export const PACKAGE_TYPES = Object.freeze({
  EVIDENCE: "evidence-package",
  SPEC: "spec-package",
  CODE: "code-package",
});

export const PACKAGE_STATUS = Object.freeze({
  DRAFT: "draft",
  COMPLETE: "complete",
  BLOCKED: "blocked",
});

/** 未提交时返回 null，绝不伪造提交号。 */
export function gitCommitOf(repoRoot) {
  try {
    const commit = execFileSync("git", ["rev-parse", "HEAD"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    return /^[0-9a-f]{40}$/.test(commit) ? commit : null;
  } catch {
    return null;
  }
}

export function gitWorktreeDirty(repoRoot) {
  try {
    const status = execFileSync("git", ["status", "--porcelain"], {
      cwd: repoRoot,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    });
    return status.trim().length > 0;
  } catch {
    return null;
  }
}

export function slugify(value) {
  return String(value ?? "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60) || "package";
}

export function makePackageId(prefix, label, now = new Date()) {
  const stamp = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  return `${prefix}-${slugify(label)}-${stamp}`;
}

/** 包根相对 POSIX 路径；拒绝逃出包目录的引用。 */
export function packageRelative(packageRoot, absolutePath) {
  const rel = relative(resolve(packageRoot), resolve(absolutePath));
  if (rel.startsWith("..") || rel.length === 0) {
    throw new Error(`path escapes the package root: ${absolutePath}`);
  }
  return rel.split(sep).join("/");
}

export class PackageWriter {
  /**
   * @param {object} options
   * @param {string} options.root        包目录绝对路径（必须不存在或为空，不覆盖已有包）
   * @param {string} options.packageType PACKAGE_TYPES 之一
   * @param {string} options.packageId
   * @param {string} options.packageVersion
   * @param {object} options.producer    { project, version, git_commit, git_dirty }
   * @param {Array}  [options.inputs]
   */
  constructor({ root, packageType, packageId, packageVersion, producer, inputs = [], now = new Date() }) {
    if (!Object.values(PACKAGE_TYPES).includes(packageType)) {
      throw new Error(`unknown package_type: ${packageType}`);
    }
    this.root = resolve(root);
    if (existsSync(this.root) && readdirSync(this.root).length > 0) {
      throw new Error(`refusing to overwrite a non-empty output directory: ${this.root}`);
    }
    mkdirSync(this.root, { recursive: true });
    this.packageType = packageType;
    this.packageId = packageId;
    this.packageVersion = packageVersion;
    this.producer = producer;
    this.inputs = inputs;
    this.createdAt = now.toISOString();
    this.files = [];
    this.gaps = [];
  }

  absolute(relativePath) {
    const target = resolve(this.root, relativePath);
    packageRelative(this.root, target);
    return target;
  }

  ensureDir(relativePath) {
    const target = this.absolute(relativePath);
    mkdirSync(target, { recursive: true });
    return target;
  }

  /** 写文件并登记；登记的一定是真实写出的文件。 */
  writeFile(relativePath, contents, purpose) {
    const target = this.absolute(relativePath);
    mkdirSync(dirname(target), { recursive: true });
    const buffer = Buffer.isBuffer(contents) ? contents : Buffer.from(String(contents), "utf8");
    assertNotSymlink(target);
    writeFileSync(target, buffer);
    this.register(relativePath, purpose);
    return target;
  }

  writeJsonFile(relativePath, value, purpose) {
    return this.writeFile(relativePath, `${JSON.stringify(value, null, 2)}\n`, purpose);
  }

  /** 登记一个已经写进包里的文件（例如截图由浏览器直接落盘）。 */
  register(relativePath, purpose) {
    const normalized = packageRelative(this.root, this.absolute(relativePath));
    if (!existsSync(this.absolute(relativePath))) {
      throw new Error(`cannot register a file that does not exist: ${normalized}`);
    }
    const existing = this.files.find((entry) => entry.path === normalized);
    const stats = statSync(this.absolute(relativePath));
    const record = {
      path: normalized,
      purpose: purpose ?? existing?.purpose ?? "unspecified",
      bytes: stats.size,
      sha256: sha256Buffer(readFileSync(this.absolute(relativePath))),
    };
    if (existing) Object.assign(existing, record);
    else this.files.push(record);
    return normalized;
  }

  registerDirectory(relativeDir, purpose) {
    const dir = this.absolute(relativeDir);
    if (!existsSync(dir)) return [];
    const out = [];
    for (const name of readdirSync(dir)) {
      const child = join(relativeDir, name);
      if (statSync(this.absolute(child)).isDirectory()) out.push(...this.registerDirectory(child, purpose));
      else out.push(this.register(child, purpose));
    }
    return out;
  }

  /**
   * 记录缺口。`blocking` 表示该缺口影响本包声明的必需交付范围 —— 存在未解决的
   * blocking 缺口时 seal() 不允许 status=complete。
   */
  addGap({ id, what, why, impact, owner_stage, blocking = false }) {
    this.gaps.push({ id, what, why, impact, owner_stage, blocking: Boolean(blocking) });
  }

  get blockingGaps() {
    return this.gaps.filter((gap) => gap.blocking);
  }

  /**
   * 重新核验已登记文件与磁盘实物是否一致；不一致就按实物刷新登记。
   *
   * 为什么需要（独立审计 F-6）：登记发生在生成时，而 `next build` 会**改写**
   * 交付目录里的文件（例如往 `next-env.d.ts` 里加 `.next/types/routes.d.ts` 引用）。
   * 封包时不重新核验，清单里的 bytes/sha256 就和实物对不上 —— 上一轮代码包
   * 13 个登记文件里有 1 个哈希是错的。
   *
   * 返回被刷新的条目与已消失的文件，供交接文档如实记录。
   */
  refreshRegisteredFiles() {
    const refreshed = [];
    const missing = [];
    for (const entry of [...this.files]) {
      const absolute = this.absolute(entry.path);
      if (!existsSync(absolute)) {
        missing.push(entry.path);
        continue;
      }
      const bytes = statSync(absolute).size;
      const digest = sha256Buffer(readFileSync(absolute));
      if (bytes === entry.bytes && digest === entry.sha256) continue;
      refreshed.push({ path: entry.path, was: { bytes: entry.bytes, sha256: entry.sha256 }, now: { bytes, sha256: digest } });
      entry.bytes = bytes;
      entry.sha256 = digest;
    }
    // 消失的文件不能继续登记 —— 清单只登记真实存在的文件。
    this.files = this.files.filter((entry) => !missing.includes(entry.path));
    return { refreshed, missing };
  }

  seal({ status, handoffMarkdown, extra = {} }) {
    if (status === PACKAGE_STATUS.COMPLETE && this.blockingGaps.length > 0) {
      throw new Error(
        `cannot seal as complete with ${this.blockingGaps.length} blocking gap(s): ` +
          this.blockingGaps.map((gap) => gap.id).join(", "),
      );
    }
    if (handoffMarkdown !== undefined) {
      this.writeFile("HANDOFF.md", handoffMarkdown, "交接说明");
    }
    const manifest = {
      contract_version: CONTRACT_VERSION,
      package_type: this.packageType,
      package_id: this.packageId,
      package_version: this.packageVersion,
      created_at: this.createdAt,
      producer: this.producer,
      inputs: this.inputs,
      status,
      ...extra,
      files: [...this.files].sort((a, b) => a.path.localeCompare(b.path)),
      gaps: this.gaps,
    };
    writeJson(join(this.root, "manifest.json"), manifest);
    return manifest;
  }
}

function assertNotSymlink(target) {
  if (existsSync(target) && lstatSync(target).isSymbolicLink()) {
    throw new Error(`refusing to write through a symlink: ${target}`);
  }
}

/** 读取一个已存在的包 manifest 并做基本校验（下游只读消费入口用）。 */
export function readPackageManifest(packageRoot, expectedType) {
  const manifestPath = join(resolve(packageRoot), "manifest.json");
  if (!existsSync(manifestPath)) {
    throw new Error(`not a handoff package (no manifest.json): ${packageRoot}`);
  }
  const manifest = JSON.parse(readFileSync(manifestPath, "utf8"));
  if (manifest.contract_version !== CONTRACT_VERSION) {
    throw new Error(
      `unsupported contract_version ${JSON.stringify(manifest.contract_version)}; this project supports ${CONTRACT_VERSION}`,
    );
  }
  if (expectedType && manifest.package_type !== expectedType) {
    throw new Error(`expected a ${expectedType}, got ${JSON.stringify(manifest.package_type)}`);
  }
  return manifest;
}
