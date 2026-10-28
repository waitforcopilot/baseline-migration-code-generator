#!/usr/bin/env node
/**
 * code-generator CLI。
 *
 *   node src/cli.mjs generate --spec <Spec包> --architecture <architecture.json> --out <新代码包>
 *                            [--verify] [--verify-port 3999]
 *   node src/cli.mjs inspect --spec <Spec包>
 *   node src/cli.mjs adapters
 *
 * `--verify` 会在生成后真实安装依赖、构建、起服务并按验收用例打请求；
 * 需要 `.env.local` 里的数据库连接，或通过 --db-* 参数提供**测试库**连接。
 */

import { join, resolve } from "node:path";
import { rmSync } from "node:fs";

import { ADAPTERS, loadArchitecture } from "./architecture.mjs";
import { generate, seal } from "./generate-run.mjs";
import { SpecPackage } from "./input/spec-package.mjs";
import { spawnSync } from "node:child_process";

import {
  assertNoApiProxy,
  installAndBuild,
  summarizeValidation,
  verifyAgainstDatabase,
  writeEnvFile,
} from "./validation/verify.mjs";

const USAGE = `用法：
  code-generator generate --spec <spec-package> --architecture <architecture.json> --out <output-dir>
                          [--verify] [--verify-port <port>]
                          [--db-host <h> --db-port <p> --db-user <u> --db-password <p> --db-name <n>]
                          [--liveness-mutate "<cmd>" --liveness-undo "<cmd>" --liveness-path <a.b[,c.d]>]
                          [--allow-write-verification]   # 允许执行写用例（会真的写测试库）
                          [--write-case-hook "<cmd>"]     # 每个写用例前后各执行一次（环境变量 VERIFY_PHASE=before|after、VERIFY_CASE_ID、VERIFY_STATUS、VERIFY_RESPONSE_BODY），由调用方摆好/清理库状态
                          [--verify-session-user <值>]    # 架构声明了 session 来源时，验证请求带的会话头取值
  code-generator inspect --spec <spec-package>
  code-generator adapters
`;

function flag(argv, name) {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
}

async function main(argv) {
  const [command, ...rest] = argv;
  if (!command || command === "--help" || command === "-h") {
    process.stdout.write(USAGE);
    return 0;
  }

  if (command === "adapters") {
    process.stdout.write(`${JSON.stringify({ implemented: Object.values(ADAPTERS) }, null, 2)}\n`);
    return 0;
  }

  if (command === "inspect") {
    const specRoot = flag(rest, "--spec");
    if (!specRoot) throw new Error("--spec <spec-package> is required");
    const input = new SpecPackage(specRoot);
    process.stdout.write(
      `${JSON.stringify(
        {
          ok: true,
          identity: input.identity,
          file_problems: input.verifyFiles(),
          readiness: input.specManifest.readiness,
          operations: input.specManifest.operations,
        },
        null,
        2,
      )}\n`,
    );
    return 0;
  }

  if (command !== "generate") throw new Error(`unknown command ${JSON.stringify(command)}\n\n${USAGE}`);

  const specRoot = flag(rest, "--spec");
  const architecturePath = flag(rest, "--architecture");
  const outDir = flag(rest, "--out");
  if (!specRoot) throw new Error("--spec <spec-package> is required");
  if (!architecturePath) throw new Error("--architecture <architecture.json> is required");
  if (!outDir) throw new Error("--out <output-dir> is required");

  const architecture = loadArchitecture(architecturePath);
  const { writer, input, implementationMap } = generate({
    specRoot: resolve(specRoot),
    architecture,
    outDir: resolve(outDir),
  });

  const validation = {
    no_api_proxy: assertNoApiProxy(writer.absolute("project")),
    build: null,
    runtime: null,
    note: "未执行构建与运行验证（未传 --verify）。build 通过或 HTTP 200 都不足以声明后端完成。",
  };

  if (rest.includes("--verify")) {
    const projectDir = writer.absolute("project");
    const env = {
      [architecture.database.env_var_names.host]: flag(rest, "--db-host") ?? "127.0.0.1",
      [architecture.database.env_var_names.port]: flag(rest, "--db-port") ?? "3306",
      [architecture.database.env_var_names.user]: flag(rest, "--db-user") ?? "root",
      [architecture.database.env_var_names.password]: flag(rest, "--db-password") ?? "",
      [architecture.database.env_var_names.database]: flag(rest, "--db-name") ?? "",
    };
    // F-3：`.env.local` 的删除放进 finally —— 验证中途抛错时它以前会被留在交付目录里。
    try {
      writeEnvFile(projectDir, env);
      validation.build = installAndBuild({ projectDir, packageManager: architecture.package_manager });
      validation.note = "已执行真实安装、类型检查与生产构建。";
      if (validation.build.verdict === "passed") {
        const sessionUser = flag(rest, "--verify-session-user");
        const sessionHeader = architecture.session?.user_id?.header ?? null;
        const withSession = (testCase) =>
          sessionHeader && sessionUser !== undefined
            ? { ...testCase, input: { ...testCase.input, headers: [...(testCase.input.headers ?? []), { name: sessionHeader, value: sessionUser }] } }
            : testCase;
        const cases = input.acceptanceCases.filter(
          (testCase) =>
            testCase.kind === "api_operation" &&
            implementationMap.implemented.some((entry) => testCase.case_id === `api-${entry.operation_id}`),
        ).map(withSession);
        // 样本按用例带上，供响应形状断言使用（F-2）。
        const samplesByCase = new Map();
        for (const testCase of cases) {
          const reference = testCase.expected?.sample_ref;
          if (reference && input.has(reference)) samplesByCase.set(testCase.case_id, input.readJson(reference));
        }
        // 负向断言（F-1 回归）：被拒绝的形态 + 一个从未观察过的形态。
        const refusedShapes = [];
        for (const refusal of implementationMap.refused) {
          const api = input.apiOperations.find((operation) => operation.operation_id === refusal.operation_id);
          if (!api) continue;
          const url = new URL(api.exact_url);
          refusedShapes.push({
            label: `refused:${refusal.operation_id}`,
            path: url.pathname,
            query: url.search.slice(1),
            method: api.method,
          });
        }
        for (const entry of implementationMap.implemented.slice(0, 1)) {
          refusedShapes.push({
            label: `never-observed:${entry.operation_id}`,
            path: entry.path_template,
            query: "totallyUnknownParameter=1",
            method: entry.method,
          });
        }

        const mutateCommand = flag(rest, "--liveness-mutate");
        const undoCommand = flag(rest, "--liveness-undo");
        const shell = (command, label) => {
          const result = spawnSync("bash", ["-c", command], { encoding: "utf8", timeout: 60_000 });
          if (result.status !== 0) {
            throw new Error(`${label} command failed (exit ${result.status}): ${(result.stderr ?? "").slice(0, 500)}`);
          }
        };
        validation.runtime = await verifyAgainstDatabase({
          projectDir,
          port: Number(flag(rest, "--verify-port") ?? 3999),
          env,
          cases,
          samplesByCase,
          refusedShapes,
          packageManager: architecture.package_manager,
          allowWriteCases: rest.includes("--allow-write-verification"),
          frontend: implementationMap.frontend,
          componentsSpec: input.has("spec/components.json") ? input.readJson("spec/components.json") : null,
          livenessPaths: (flag(rest, "--liveness-path") ?? "").split(",").map((path) => path.trim()).filter(Boolean),
          ...(flag(rest, "--write-case-hook")
            ? (() => {
                const run = (phase, testCase, record) => {
                  const result = spawnSync("bash", ["-c", flag(rest, "--write-case-hook")], {
                    encoding: "utf8",
                    timeout: 60_000,
                    env: { ...process.env, VERIFY_PHASE: phase, VERIFY_CASE_ID: testCase.case_id, VERIFY_STATUS: String(record?.status ?? ""), VERIFY_RESPONSE_BODY: JSON.stringify(record?.body ?? null) },
                  });
                  if (result.status !== 0) throw new Error(`exit ${result.status}: ${(result.stderr ?? "").slice(0, 300)}`);
                };
                return { beforeWriteCase: async (testCase) => run("before", testCase, null), afterWriteCase: async (testCase, record) => run("after", testCase, record) };
              })()
            : {}),
          mutateFixture:
            mutateCommand && undoCommand
              ? {
                  mutate: async () => shell(mutateCommand, "--liveness-mutate"),
                  undo: async () => shell(undoCommand, "--liveness-undo"),
                }
              : null,
        });
      }
    } finally {
      // 生成工程的 node_modules / .next / .env.local 是本机运行产物，不登记进交付清单；
      // 连接配置更不能随交付包被搬走。
      try {
        rmSync(join(projectDir, ".env.local"), { force: true });
      } catch {
        // 删不掉也不能掩盖 —— 它本来就不在 manifest.files 里，且 project/.gitignore 排除它。
      }
    }
  }

  // ---- F-2：把验证失败传播成阻断缺口与非零退出 ----
  const summary = summarizeValidation(validation);
  validation.summary = summary;
  if (summary.verdict === "failed") {
    writer.addGap({
      id: "G5-validation-failed",
      what: `实际验证有 ${summary.failed_checks.length} 项失败：${summary.failed_checks.map((check) => check.name).join(", ")}`,
      why: JSON.stringify(summary.failed_checks).slice(0, 1200),
      impact: "该代码包未通过实际验证，不构成可交付的后端。",
      owner_stage: "code-generator（若是生成缺陷）/ spec-analyzer（若是契约缺陷）",
      blocking: true,
    });
  }

  const manifest = seal({ writer, input, implementationMap, architecture, validation });
  process.stdout.write(
    `${JSON.stringify(
      {
        ok: manifest.status !== "blocked",
        package_root: writer.root,
        package_id: manifest.package_id,
        status: manifest.status,
        implemented: implementationMap.implemented.length,
        refused: implementationMap.refused.length,
        gaps: manifest.gaps.length,
        blocking_gaps: manifest.gaps.filter((gap) => gap.blocking).map((gap) => gap.id),
        validation: {
          build_exit_code: validation.build?.build?.exit_code ?? null,
          requests: validation.runtime?.requests?.length ?? 0,
          liveness: validation.runtime?.liveness?.verdict ?? "not_run",
          verdict: summary.verdict,
          static_verdict: summary.static_verdict,
          missing_required: summary.missing_required,
          failed_checks: summary.failed_checks.map((check) => check.name),
        },
      },
      null,
      2,
    )}\n`,
  );
  return manifest.status === "blocked" ? 2 : 0;
}

main(process.argv.slice(2))
  .then((code) => {
    process.exitCode = code;
  })
  .catch((error) => {
    process.stderr.write(`FAIL: ${error instanceof Error ? error.message : String(error)}\n`);
    process.exitCode = 1;
  });
