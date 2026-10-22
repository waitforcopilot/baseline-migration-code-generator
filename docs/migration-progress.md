# code-generator 迁移进度（第一轮）

> 本文件是实施交接记录，不是验收结论。
> **本轮没有项目组的最终架构输入。** 下面所有「验证通过」都是在一个本地受控夹具架构
> （Next.js Route Handlers + mysql2 + 一次性 MySQL 实例）上取得的，
> 不构成「已按项目组要求完成目标工程」的结论。

## 1. 身份

| 项 | 值 |
|---|---|
| 迁移日期 | 2026-09-20 |
| 来源仓库 | `/Users/waitforpro/source/ai-website-cloner-baseline` |
| 来源提交（只读核对） | `e36e4021058e5ec155d38d3652a90ce066b1a9df` |
| 来源工作区差异 | 仅 `?? docs/audits/2026-09-20-...-handoff-audit.md`，源码无未提交改动 |
| 本项目起始 HEAD | `62682d1b2643e8a18031212c09be3b2498e8f9f9` |
| 本项目结束 HEAD | `62682d1b2643e8a18031212c09be3b2498e8f9f9`（**未提交**） |
| 运行环境 | Node v24.18.0，macOS 26.4 arm64 |
| 生成器自身依赖 | **无第三方依赖**。依赖只出现在它**生成的工程**里（next/react/react-dom/mysql2 + typescript 等 devDeps）。 |

### 待审文件清单（未提交）

```text
.gitignore                                （修改：见 §6 G-1）
package.json
examples/fixture-architecture.json
src/cli.mjs
src/architecture.mjs
src/generate-run.mjs
src/delivery.mjs
src/input/spec-package.mjs
src/adapters/nextjs-mysql/emit-route.mjs
src/adapters/nextjs-mysql/scaffold.mjs
src/validation/verify.mjs
src/lib/package-shell.mjs
src/lib/redact.mjs
tests/unit.test.mjs
tests/fixtures/spec-package/**           （一个完整的 Spec 包夹具，31 个文件）
```

文件哈希见汇总报告 §2。

## 2. README 任务逐项状态

| 编号 | 任务 | 状态 | 依据 / 原因 |
|---|---|---|---|
| G1 | 架构输入与 Spec 读取 | **完成** | `src/architecture.mjs` 校验 `$schema`、必填项，并在技术栈没有对应**已实现**适配器时**显式拒绝**（有测试覆盖 java/spring-boot 与 postgres/pg 两种拒绝）。绝不回退 Next.js。`src/input/spec-package.mjs` 校验 `contract_version`、`package_type`、`files[]` 的存在性/字节数/sha256。 |
| G2 | 适配器边界和目标骨架 | **完成（仅一个适配器）** | 读 Spec / 产出文件 / 验证 三层与具体框架解耦：`ADAPTERS` 是**事实清单**，`node src/cli.mjs adapters` 只列出已实现的那一个。骨架只在架构输入匹配时生成。 |
| G3 | 前端 | **未完成** | **本适配器不生成前端。** 旧项目的前端产出主要是 clone Skill 的 Agent 流程，不是可复用脚本，本轮未迁移。架构输入声明了前端时，会产生 **blocking** 缺口 `G3-frontend-not-implemented` 并在 `implementation-map.json` 写明未生成及原因 —— 不生成空壳冒充完成。 |
| G4 | 后端 | **完成（在已实现适配器范围内）** | 从 API/数据库契约生成路由、参数绑定、结果组装与错误行为，实测可跑。缺必需契约的操作**显式拒绝生成**（接口在工程里根本不存在，调用方拿到 404，而不是默认值/假数据）。认证集成本轮未实现（见 G-3）。 |
| G5 | 集成与验证 | **部分完成** | 已完成：真实 `npm install` → `tsc --noEmit` → `next build` → 起真服务 → 按验收用例打真请求 → **活性检查（改测试库数据 → 响应跟着变 → 撤销后恢复）**。生成后端对同一请求的响应与遗留目标**字节级一致**。**未完成**：前端→后端的联通验证（因为不生成前端）。 |
| G6 | 交付与可替换性 | **部分完成** | 已完成：`DELIVERY.md`（依赖/配置/启动/实测结果/拒绝清单/偏差）、`implementation-map.json`、`validation/results.json`；Spec 包换路径后仍可生成（有测试）；不依赖旧源码/兄弟仓库即可运行（有测试）。**未完成**：第二种技术栈 —— 按 README「只在项目组明确要求时开发」，本轮没有该要求。 |

## 3. 来源 → 新位置映射

| 旧文件 / 函数 | 新位置 | 处理方式 | 理由 |
|---|---|---|---|
| `scripts/generate-backend-from-spec.mjs` 的 `replaceNamedSqlParameters` | `src/adapters/nextjs-mysql/emit-route.mjs` | **原样迁移** | 引号/转义感知的 `:name` 替换；字符串字面量里的冒号不会被当成参数（有测试）。 |
| 同上 的 `applyRequestTransform` / `requestExpression` / `readColumn` | 同上 | **原样迁移** | `like_contains` / `epoch_ms_to_mysql_datetime` / `mysql_datetime_to_epoch_ms` 的实现逐字保留；补上了 `like_prefix` / `like_suffix`（分析器会产出这两个 transform）。 |
| 同上 的 `renderStatement` LIMIT/OFFSET 处理 | 同上 | **原样迁移语义** | LIMIT/OFFSET 必须绑定**预先算好的数字**（`offset`/`pageSize`），不能把原始查询串交给 mysql2 —— 否则会被当成带引号的字符串而被 MySQL 拒绝。这是旧代码注释里记录的真实缺陷，保留为实现约束。 |
| 同上 的 `responsePlan` / `emitOperationBody` / `emitRouteFile` | 同上 | **重写，保留语义** | 适配本项目的 Spec 形状（`placeholder` 而不是 `generator_parameter`）。保留：`data.list` / `data` 两种组装形态、`total` 来自 COUNT 语句、多操作同路由按 query 参数分派。 |
| 同上 的 `SUPPORTED_TRANSFORMS` 白名单 | `refusalReasons()` | **迁移并强化** | 未知 transform、未实现的参数来源、未消解的歧义、Spec 标记的绑定不完整 —— 任一成立即**拒绝生成该操作**，不产出兜底代码（有测试）。 |
| 同上 的 `pool()` / 环境变量装配 | `src/adapters/nextjs-mysql/scaffold.mjs` 的 `dbModule()` | **适配** | 连接参数只从环境变量读取；生成代码与交付包里都不含凭据。`.env.local` 在验证后被删除，且从不登记进 `manifest.files`。 |
| 旧仓库的 `src/`、`public/`、`components.json`、Next/TS/PostCSS/ESLint 配置与 package 文件 | `src/adapters/nextjs-mysql/scaffold.mjs` | **只取后端所需部分** | 只保留跑 Route Handlers 需要的 `package.json` / `tsconfig` / `next.config` / `next-env.d.ts`。shadcn/Tailwind 前端骨架**未迁移**（本适配器不生成前端）。 |
| `scripts/verify-generated-backend-with-server.mjs` | `src/validation/verify.mjs` 的 `verifyAgainstDatabase` | **重写，保留语义** | 起真服务、打真请求、比对真响应。 |
| `scripts/check-no-hardcoded-db-rows.mjs` | 同上 的活性检查 | **迁移核心断言** | 「改数据库里的行 → 响应必须跟着变 → 撤销后恢复」。这是区分真查库与硬编码/假数据的唯一有效判据；HTTP 200 或 build 通过都不算。 |
| `scripts/assert-generated-backend-no-api-proxy.mjs` | 同上 的 `assertNoApiProxy` | **重写，保留语义** | 静态扫描生成工程，禁止 `rewrites()` / 代理中间件把请求转回原站冒充独立后端（有测试）。 |
| `scripts/record-build-manifest.mjs`、`scan-linked-assets.mjs` | `implementation-map.json` | **重写** | 记录实际生成文件/接口与输入 Spec 的对应关系；不依赖旧源码目录。 |
| `scripts/generate-api-client-headers.mjs`、`generate-api-proxy-config.mjs` | — | **暂不迁移** | 前者属前端；后者是代理配置 —— README G4 明确禁止用透明代理替代承诺的独立后端，本轮不生成任何代理配置。 |
| `scripts/check-runtime-page-parity.mjs`、`runtime-data-binding.mjs`、`check-no-render-error.mjs`、`check-screenshot-not-faded.mjs`、`check-deliverable-behavior.mjs` | — | **暂不迁移** | 全部是**页面级**运行时检查。本轮不生成前端，没有页面可检查。 |
| `scripts/seal-project-evidence.mjs`、`validate-spec-assets.mjs` | — | **不迁移** | 前者是旧 Run 封存；后者会写回输入 Spec 的 readiness —— 本项目**不回写输入**。 |
| `scripts/generate-backend-from-spec.mjs` 的框架 session/actor 绑定、软删除、XLSX 序列化、placeholder 豁免路由 | — | **暂不迁移** | 本项目的 Spec 里没有对应的证据来源（框架画像是可选输入，本轮夹具未配置）。宁可不实现也不假装支持 —— 遇到这些 transform 会走拒绝路径。 |

## 4. 原 import 依赖如何解除

- **不 import 旧仓库、不 import 兄弟仓库**（有 grep 测试）。`src/lib/*` 是三仓库的**兼容副本**，
  不是共享源码依赖，没有软链接。
- **不回写输入 Spec**：`seal()` 只写本包目录。有测试对 Spec 包目录逐文件哈希做前后比对。
- **不重新分析、不补采**：生成器不 import 任何分析模块，也不访问网络；
  Spec 里缺什么就拒绝什么。
- **不依赖旧 Run 目录**：没有 `run-manifest.json`、没有 `phase2_status`、没有 `generator_ready` 回写。
- **不遍历生产历史 Run**：旧 `check-assembler-regression.mjs` 会遍历 `output/` 下所有历史 Run，
  本项目不这么做 —— 回归夹具是一个**自带的、路径可搬移的** Spec 包副本。

## 5. 实际运行记录

### 架构输入（本地夹具）

`examples/fixture-architecture.json`：Next.js Route Handlers + mysql2，无前端要求，
`decided_by` 明确写着「本地夹具……不代表任何项目组的最终架构选型」。

### 生成 + 真实验证

```text
$ node src/cli.mjs generate --spec ../spec-analyzer/output/chain \
    --architecture examples/fixture-architecture.json --out output/chain \
    --verify --verify-port 3998 \
    --db-host 127.0.0.1 --db-port 33061 --db-user root --db-password '' --db-name baseline_fixture \
    --liveness-mutate "mysql ... -e \"UPDATE cms_article SET title='LIVENESS_PROBE' WHERE id=22\"" \
    --liveness-undo   "mysql ... -e \"UPDATE cms_article SET title='夹具文章 22' WHERE id=22\""
{
  "ok": true,
  "package_root": "/Users/waitforpro/source/baseline/code-generator/output/chain",
  "package_id": "code-db-asset-20260920T011749Z",
  "status": "complete",
  "implemented": 1,
  "refused": 1,
  "gaps": 3,
  "blocking_gaps": [],
  "validation": { "build_exit_code": 0, "requests": 1, "liveness": true }
}
```

`validation/results.json` 里的实际命令与退出码：

| 检查 | 命令 | 退出码 | 耗时 |
|---|---|---:|---:|
| 依赖安装 | `npm install --no-audit --no-fund` | **0** | 3149ms |
| 类型检查 | `npm run typecheck`（`tsc --noEmit`） | **0** | 901ms |
| 生产构建 | `npm run build`（`next build`） | **0** | 3242ms |
| 反向代理静态检查 | `assertNoApiProxy` | **passed**（0 处发现） | — |

真实请求（生成后端跑在 3998，遗留目标跑在 8971）：

```text
GET http://127.0.0.1:3998/api/article/page?pageNo=1&pageSize=5&status=0 → 200
{"code":0,"msg":"","data":{"total":15,"list":[{"id":22,...},{"id":21,...},{"id":19,...},{"id":18,...},{"id":16,...}]}}
```

与遗留目标同一请求的响应做 `JSON.stringify` 全等比较：

```text
identical: true
```

活性检查：

```text
probe_case_id          : api-get-api-article-page-shape-eb649526e8b8
changed_after_mutation : true
restored_after_undo    : true
结论                   : 改动测试库的数据后响应随之变化，证明响应来自实际查询，不是硬编码或假数据。
```

### 生成的路由（节选，`project/src/app/api/article/page/route.ts`）

```ts
const pageSize = Number(url.searchParams.get("pageSize") ?? 0);
const page = Number(url.searchParams.get("pageNo") ?? 1);
if (!Number.isInteger(pageSize) || pageSize < 0 || !Number.isInteger(page)) {
  return Response.json({ error: "invalid pagination parameters" }, { status: 400 });
}
const offset = (page - 1) * pageSize;          // page_base=1 来自 Spec 的实际观察证明
const rows0 = await runQuery(
  "SELECT id, title, author, status, view_count, create_time FROM cms_article WHERE status = ? ORDER BY id DESC LIMIT ? OFFSET ?",
  [url.searchParams.get("status"), pageSize, offset],
  "GET /api/article/page (get-api-article-page-shape-eb649526e8b8)",
);
```

### 拒绝路径（实测）

```text
implementation-map.json → refused:
[{
  "operation_id": "get-api-article-page-shape-09c5cb06b1f1",
  "reasons": ["Spec 的 readiness.operations_must_be_refused 列出了该操作；缺 pagination_page_base"]
}]
```

该操作在生成工程里**没有任何代码**。它与另一个已实现操作共用 `GET /api/article/page`，
但只有被实现的那一个进了路由文件。

```text
$ node src/cli.mjs generate --spec <包> --architecture <java/spring-boot 的架构输入> --out /tmp/x
FAIL: architecture input: no implemented adapter for typescript/spring-boot/rest + mysql/mysql2.
Implemented adapters: nextjs-route-handlers+mysql. 拒绝生成 —— 不会回退到其他技术栈。
（退出码 1）
```

### 一次被验证抓到的真实缺陷

第一次带 `--verify` 运行时 `tsc --noEmit` 退出码 2：

```text
src/lib/db.ts(37,33): error TS2769: No overload matches this call.
  Argument of type 'unknown[]' is not assignable to parameter of type 'ExecuteValues | undefined'.
```

原因是 `dbModule()` 把绑定值声明成了 `unknown[]`。已修为显式的 `BindValue` 联合类型。
这条记录保留在这里，是因为它说明**验证是真的在跑**，不是走过场。

## 6. 实际测试结果（原始输出）

```text
$ npm test
> node --test tests/*.test.mjs

✔ SQL 占位符替换是引号感知的：字符串里的 :name 不是参数 (0.615333ms)
✔ 路由文件路径由 path_template 推导 (0.052583ms)
✔ 拒绝生成：绑定不完整、未知 transform、未消解歧义都必须拒绝 (0.1305ms)
✔ 拒绝生成的操作不会产出任何兜底代码 (0.134291ms)
✔ LIMIT/OFFSET 绑定预先算好的数字，且 page_base 来自 Spec 而不是生成器 (0.211333ms)
✔ datetime → epoch 的响应侧 transform 生成真实转换代码 (0.068042ms)
✔ 架构输入：$schema、必填项、不支持的技术栈都显式拒绝，不回退默认栈 (1.116041ms)
✔ 反向代理静态检查能抓到 rewrites (0.404584ms)
✔ 生成：遵从 Spec 的 readiness；被要求拒绝的操作不生成 (26.913625ms)
✔ 输入只读：生成不会写入 Spec 包 (83.343417ms)
✔ Spec 包移到新路径后仍可生成（包内引用是包根相对的） (57.153542ms)
✔ 物理隔离：src/ 不 import 旧仓库或兄弟仓库 (4.559209ms)
✔ CLI：adapters 只列实现了的适配器；未知命令非零退出 (46.463209ms)
ℹ tests 13
ℹ suites 0
ℹ pass 13
ℹ fail 0
ℹ cancelled 0
ℹ skipped 0
ℹ todo 0
ℹ duration_ms 253.92425
（退出码 0）
```

## 7. 缺口、支持范围与安全边界

### 剩余缺口

| 编号 | 缺什么 | 影响 | 负责方 |
|---|---|---|---|
| G-1 | `.gitignore` 的 `input/` 把源码目录 `src/input/` 一起忽略了 | `src/input/spec-package.mjs` 曾无法提交。本轮已修复（锚定为 `/input/`） | 已修复 |
| G-2 | **前端生成未实现** | 交付物只有后端；前端→后端联通验证无法在本包内完成 | code-generator 下一轮 |
| G-3 | 认证集成未实现 | 需要鉴权的接口没有对应生成能力；Spec 里也没有鉴权契约证据 | spec-analyzer（需要鉴权契约）+ code-generator |
| G-4 | 写操作（INSERT/UPDATE/DELETE）生成未实测 | 夹具只覆盖读操作 | collector（授权写采集）→ spec-analyzer → code-generator |
| G-5 | 只有一个适配器 | 项目组若选择其他技术栈，当前会被显式拒绝（这是设计，不是缺陷），但意味着还没有能力 | 待项目组确定架构后 |
| G-6 | 二进制 / xlsx 响应未实现 | 对应操作会走拒绝路径 | spec-analyzer + code-generator |
| G-7 | **未在项目组确认的最终架构上验收** | 本轮所有验证都在本地夹具架构上完成 | 人类操作者 / 项目组 |

### 适配器支持范围（不要夸大）

`node src/cli.mjs adapters` 的输出就是完整的支持清单，当前只有一条：
`nextjs-route-handlers+mysql`，且 `frontend_supported: false`。
**没有 Java/.NET/Spring/其他数据库的生成能力**，这些架构输入会被显式拒绝。

### 安全 / 副作用边界

- 只写 `--out` 指定的代码包目录。输入 Spec 包只读，**不回写 readiness**（有测试）。
- 验证只连接命令行/环境变量显式指定的数据库；活性检查做一次可逆改动并立即撤销，
  必须在**授权测试库**上运行，默认不碰生产。
- `.env.local` 在验证结束后删除，且从不登记进 `manifest.files`；
  生成工程自带 `.gitignore` 排除 `node_modules/`、`.next/`、`.env.local`。
- 生成工程**不含反向代理**：每个接口都必须自己查库才能回答（有静态检查 + 活性检查两道）。

---

# 第二轮：审计修复与能力补齐（2026-09-20）

> 第一轮内容原样保留在上方。本节只记录本轮实际工作。
> 输入：`baseline/docs/audits/2026-09-20-three-project-migration-independent-audit.md`（总判定 FAIL）。

- 本轮起始 = 当前 HEAD：`9e01cc09d44e7f7ddac32522442700e83b0d006b`（用户在第一轮之后已提交若干文档/Skill 变更，本轮建立在其上，未覆盖）。
- 本轮结束时的提交与推送情况见汇总报告。
- **完整的逐项处理、实际验证结果、新交付包身份与未完成项，见汇总报告的「本轮修复报告」章节：**
  `/Users/waitforpro/source/baseline/docs/three-project-migration-report.md`
- 本轮原始测试输出：`/Users/waitforpro/source/baseline/docs/evidence/2026-09-20-fix-round/tests-code-generator.txt`

## 本仓库本轮要点

| 审计项 / 任务 | 处理 | 实际验证 |
|---|---|---|
| F-1 拒绝形态仍执行 SQL | `emit-route.mjs` 新增请求形态守卫：参数名集合必须与某个已观察形态**完全相等**，否则在任何 `runQuery` 之前返回 501 并带确切理由 | 单元测试断言守卫位置早于第一条 runQuery；`--verify` 内置负向断言，实测被拒绝形态与从未观察形态均得到 501 且响应无 data |
| F-2 失败不传播 | `verify.mjs` 每项产出 verdict + `summarizeValidation`；CLI 把 failed 转阻断缺口与非零退出；验收用例真的断言 HTTP 状态与响应形状 | 五种故障注入全部得到 failed；封包级注入得到 `status: blocked`；**本轮真实触发过一次**（活性探针错选写用例），退出码 2 |
| F-3 异常不撤销 | mutation 执行后撤销进入 `finally`；`.env.local` 删除移入 CLI `finally` | 读链活性检查全过程 passed（变化→撤销→恢复）；`.env.local` 验证后确认不存在 |
| F-6 清单与实物不一致 | `package-shell.mjs` 新增 `refreshRegisteredFiles()`，封包前按磁盘实物重新核验并刷新 | 实测刷新条目正是审计点名的 `project/next-env.d.ts`；封包后 15/15 一致 |
| G3 前端生成 | 新增 `emit-page.mjs`：结构来自**实测矩形包含关系**，样式只写实测计算样式，文案按证据决定数据渲染或逐字渲染，交互只接已观察行为，未证明的列显式留空 | 真浏览器验证：渲染 5 行 = 接口 5 行，首行字段值逐字相等，5 个显式空单元格，无控制台报错 |
| G4 写操作生成 | 支持 POST/写语句与 `insert_generated_key`（需佐证）；`runWrite` 返回真实 insertId | 实测 POST 路由真实执行 INSERT，返回真实新建主键（28，不是样本里的 26） |
| 前端验证自动化 | 新增 playwright 为本仓库 devDependency；`verifyFrontendRender` 在真浏览器里断言 | 第一版只看 SSR HTML 的检查被自己证伪（客户端取数的行根本不在 HTML 里），已改为真浏览器 DOM 检查 |

**本仓库未完成**：像素级视觉比对未自动化；F-3 异常路径未做成注入用例；
只有一个适配器（其他栈显式拒绝）；与统一 `clone-website` Skill 的联调未做。

---

# 单对象读形态与 demo03 窄试运行（2026-10-19，编码者 Claude Sonnet 5.5，用户授权）

> 以上内容原样保留。本节只记录本次实际工作；独立审计未做，下列均为实施者自检。

## 修改

- `src/adapters/nextjs-mysql/emit-route.mjs`：新增 `objectReadPlan`，生成「按 id 读一行 → `data: {字段: 映射(rows[0])}`」。
  - 触发条件：`response_envelope.data_path` 为空且 `payload_kind==="object"`。
  - 证据强度：`data_path` 为 NOT_PROVEN **不被当作已证明**；允许生成依据是 `payload_path==="data"` 且 `payload_evidence_level` 与 `result_assembly.evidence_level` 为 OBSERVED/DERIVED（NOT_PROVEN/缺失即拒绝）。DERIVED 表示由响应样本推出，非直接断言，已写入 `G5-object-read-evidence-*` 非阻断缺口。
  - 仅允许恰好一条 SELECT 根语句；映射必须是 `data.<单层字段>`；其他 payload_path、多语句、嵌套映射均拒绝。
  - 缺失行：返回 501 + `evidence_level: NOT_PROVEN` 的说明，不编造“对象不存在”业务体（`G5-absence-response-*` 缺口）。
  - header 绑定：按既有 `request.headers.get(...)` 取值，不当常量；缺失时在任何 SQL 前返回 400（仅在单对象读路径新增，未改动其他形态）。
  - `mysql_datetime_to_epoch_ms`：映射带 `utc_offset_minutes` 时按偏移还原（`Date(… + "Z").getTime() - offset*60000`），不再依赖服务器进程时区；无该参数时（后续修补后）整条操作被拒绝，不再回退进程时区。此改动也影响既有 list 形态中带该参数的映射。
- `src/generate-run.mjs`：为已生成的单对象读操作追加上述非阻断缺口（进 DELIVERY/HANDOFF）。
- `tests/object-read.test.mjs`：5 个新测试（加载生成的路由，用内存假 db 实际执行）。
- 架构 `frontend` 为**可选**（`architecture.mjs` 中 `raw.frontend ?? null`），未改架构语义；前端“依赖被拒绝操作则不生成”规则未放宽。

## 验证（实际运行）

- `npm test`：退出码 0，35 tests，34 pass，0 fail，1 skipped（既有的条件跳过用例）。
- 变异：去掉缺失行守卫、去掉 header 守卫、放宽证据等级判定、移除 utc_offset 分支，各自使对应新测试失败（偏移变异需在非 +8 时区或断言源码才可见，已加源码断言，TZ=UTC 与默认时区均失败）；已恢复并复跑通过。
- `generate`（含 frontend 架构）→ `_codegen-trial/out-demo03-get-v2`：退出 2，blocked，implemented 1，refused 15，阻断缺口 `G3-frontend-not-generated`。
- `generate`（`architecture-backend-only.json`）→ `out-demo03-get-v2-backend-only`：退出 0，status complete（未带 --verify，complete 仅表示声明范围内生成完成），implemented 1，refused 15，无阻断缺口。
- `generate … --verify`（无数据库参数）→ `out-demo03-get-v2-backend-only-verify`：退出 2，blocked。install/typecheck/build/server_start 均通过（退出码 0）；唯一验收用例得到 HTTP 500（无数据库，DATABASE_NAME 为空，连接参数缺失），判 failed；liveness、acceptance 未完成；被拒绝形态/未观察形态的负向检查（refused_shape）在已核对的条目中为 passed。verdict=failed，不是通过。

## 风险与未完成

- 未在真实/测试库上执行路由，字段值正确性仅由内存假 db 的单元测试和逐字段静态比对支撑。
- 单对象读依赖 DERIVED 证据与 1 个样本；缺失行响应与 header 的语义均未观察。
- datetime 偏移修正会改变既有 list 形态里带 `utc_offset_minutes` 映射的输出（更贴近 Spec，但未在真实库回归）。
- 未做前端、未测写路径。

---

# 独立审计（Grok 4.7，FAIL）后的修补（2026-10-19，编码者 Claude Sonnet 5.5）

> 报告：`collector/docs/audit-reports/2026-10-19-code-generator-trial-audit.md`。以下为实施者自检，未经重新审计。

- A-CG-01：新增 list（`data.list`）与 `data` 数组映射带 `utc_offset_minutes=480` 的测试，子进程分别设 `TZ=UTC` / `TZ=Asia/Shanghai` 加载生成路由，断言结果都等于 `Date.UTC(...)`。
- A-CG-05：`readColumn` 读取 `transform_args.second_precision`；为 `seconds_as_observed_in_responses` 时截断小数秒，其它/缺失不截断（有测试）。
- A-CG-03：`objectReadPlan` 中任一映射 `evidence_level` 非 OBSERVED/DERIVED（含缺失）即整体拒绝（与 payload 证据处理一致，避免悄悄少字段）。
- A-CG-04：`mysql_datetime_to_epoch_ms` 缺 `utc_offset_minutes` 时 `refusalReasons` 拒绝该操作，不再回退进程时区。受影响既有测试：`tests/unit.test.mjs`「datetime → epoch 的响应侧 transform 生成真实转换代码」的夹具映射补上 `transform_args: {utc_offset_minutes: 480}`，断言改为匹配新表达式（未删断言）；`tests/object-read.test.mjs` 夹具补映射 `evidence_level`。
- A-CG-07：缺口散文去掉示例字面量。A-CG-02（缺 header 返回 400）、A-CG-06（包内本机绝对路径）按指示保留。
- 验证：`npm test` 退出码 0，39 tests / 38 pass / 0 fail / 1 skip。变异：去偏移、去截断、去映射证据判断、去缺偏移拒绝，各自使对应测试失败（去偏移时 list 的 TZ 测试也失败），已恢复。
- 重新生成（backend-only）→ `_codegen-trial/out-demo03-get-v3-backend-only`：退出 0，complete，implemented 1，refused 15；birthday/createTime 表达式含 `.replace(/\.\d+$/, "")` 与 `- 480 * 60000`。
- `--verify`（无 DB 参数）→ `out-demo03-get-v3-backend-only-verify`：退出 2，blocked，build 退出码 0，唯一验收用例 HTTP 500（无数据库），verdict failed；已删其 `project/node_modules`。
- 风险：仍未在真实库上跑；`second_precision` 之外的精度值保持不截断；既有 list 形态含偏移映射的输出已变（按 Spec，未真库回归）。

## 2026-10-19 本机 MySQL 真库验证（demo03 单对象 GET）
- 在本机 `output/collector-runs/_localdb`（MySQL 8.4.10，127.0.0.1:33306，时区 +08:00）用采集包 DDL 建 `yudao_demo03_student`，灌入采集到的 id=62 行；`generate --verify` 带库参数与 `--liveness-mutate/--undo`。
- 发现并修复：活性探针没带验收用例的请求头（`tenant-id`），被路由的头守卫拒绝（基线 HTTP 400，liveness failed）。`runLivenessCheck`/`probeFetch` 现在带验收用例头；补 `tests/round2.test.mjs` 一个用例（变异去头会失败）。`npm test` 40 项，39 通过、0 失败、1 条件跳过。
- 结果（v6）：`status=complete`、verdict passed、liveness passed（改名→响应随之变化→撤销恢复）；验收请求响应与采集包中该 GET 的响应 JSON 逐字节相同。注意：这是本地库、单一观察行；缺失行、缺头、写路径、前端仍未证明。

---

# demo01 端到端审计（FAIL）A-E2E-01～04 修补（2026-10-19，编码者 Claude Sonnet 5.5，基于 HEAD 7b41b5d）

> 报告：`collector/docs/audit-reports/2026-10-19-demo01-e2e-run111-audit.md`。以下为实施者自检，未经重新审计。

- A-E2E-01：缺头守卫（Spec 绑定了 `source=header` 的参数，缺该头则在任何 SQL 前返回 400，错误体与单对象读相同）从 `objectRead` 分支抽出，对所有已生成形态（list、data 数组、单对象）生效。
- A-E2E-02：`refusalOwnerStage`：拒绝原因含“未实现”（生成器自己的限制）→ `code-generator`；否则保持 `spec-analyzer / collector`；两类并存则两边都写。
- A-E2E-03：`refusalImpact` 由生成结果判断：同方法同路径有已生成形态 → 共享路由返回 501 且不执行 SQL；路径无任何已生成路由 → 404；同路径仅其它方法有路由 → 如实写“状态码由框架决定，未在本包验证”（未断言 405）。
- A-E2E-04：page_base 注释改为输出 Spec 的 `page_base_evidence_level` 与 `page_base_basis`（折成单行），缺失写“未给出”。
- 测试：新增 `tests/shared-guards.test.mjs`（list、data 数组缺头 400 且 0 次 SQL / 带头行为不变；责任与影响分类；page_base 注释）。`npm test` 退出码 0，45 tests / 44 pass / 0 fail / 1 skip。每项一次变异均使对应测试失败，已恢复。
- 重新生成（backend-only 架构，不带 --verify）：
  - demo01 Run-111（`_downstream-trial4/demo01-111-fw`）→ `out-demo01-111-fw-v2`：退出 0，complete，implemented 3，refused 13，无阻断；page 路由两个形态与 get 路由均含缺头守卫。
  - demo02（`yudao-category-20261012-17-spec`）→ `out-demo02-v2`：退出 2，blocked，implemented 0，refused 12，阻断 `G4-no-operation-implemented`（与此前 v6 的结果 0/12 blocked 一致）。
  - demo03（`yudao-student-20261018-18-spec`）→ `out-demo03-v7`：退出 0，complete，implemented 1，refused 15；get 路由与 v6 的 `route.ts` 逐字节相同（diff 无差异）。
- 风险：缺头守卫对所有绑定了 header 的形态生效，若某端点的 header 在目标上实际可选，生成路由会比目标更严（Spec 无法区分 header/会话/常量）；page_base 注释会把很长的 Spec 依据整段写进代码；未做真库验证，也未重跑 --verify。

---

# 复审（Grok 4.7，FAIL）A-E2E2-01～03 与 E-05 修补（2026-10-19，编码者 Claude Sonnet 5.5）

> 报告：`collector/docs/audit-reports/2026-10-19-code-generator-e2e-fix-reaudit.md`。以下为实施者自检，未经重新审计。

- A-E2E2-01：缺头守卫改为 `(headers.get(x) ?? "").trim() === ""`，null、空串、全空白都在 SQL 之前返回 400；同一操作内同名 header 只发一次守卫。
- A-E2E2-02：`emitRouteFile` 把自身产生的拒绝与调用方传入的拒绝合并后再算 `refusedShapes`，线上 501 的 reason 与缺口原因一致（如 `iso8601_to_mysql_datetime` 未实现）。
- A-E2E2-03：`DELIVERY.md` 的拒绝总述改为按路由区分（无路由 404 / 共享路由 501 且不查库 / 其它方法由框架决定，未在本包验证）。
- E-05：每个带 header 绑定的已生成操作新增非阻断缺口 `G5-header-required-<operation_id>`（缺头/空头 400 是生成器取舍，可能比目标更严）；`DELIVERY.md` 与 `HANDOFF.md` 写明 `status=complete` 仅表示生成范围内无阻断缺口，不是业务验收通过。
- 测试：`tests/shared-guards.test.mjs` 增至 9 个。`npm test` 退出码 0，49 tests / 48 pass / 0 fail / 1 skip。四项各做一次变异（还原为 `=== null`、去掉内部拒绝合并、恢复一刀切 404 措辞、改缺口 id），对应测试均失败，已恢复。
- 重新生成（backend-only 架构，不带 --verify）：demo01 Run-111 → `out-demo01-111-fw-v3`（complete，3/13，无阻断）；demo02 → `out-demo02-v3`（blocked，0/12，阻断 `G4-no-operation-implemented`，与此前一致）；demo03 → `out-demo03-v8`（complete，1/15，无阻断）。demo03 get 路由与 v7 的唯一差异是缺头守卫那一行（`=== null` → `?? "").trim() === ""`）。
- 风险：空/空白头同样 400 比目标可能更严（已在缺口披露）；未做真库与 `--verify` 复验。

---

# 第二轮复审 A-E2E3-01 最小修复：多值 header（2026-10-19，编码者 Claude Sonnet 5.5）

> 报告：`collector/docs/audit-reports/2026-10-19-code-generator-e2e-fix-reaudit2.md`。以下为实施者自检，未经重新审计。

- 问题：Fetch 的 `Headers#get` 把同名多值拼成 `"1, 2"` / `"1,"` / `", 1"`，原守卫只判空，仍执行 SQL。
- 修复（`emit-route.mjs`）：缺失、为空、全空白或含逗号 → SQL 之前返回 400，错误体 `{error:"missing required header", header, reason:"header is missing, empty or multi-valued"}`，所有形态一致。`G5-header-required-*` 与单对象读 G5 缺口文案同步（含逗号/多值）。
- 测试：`tests/shared-guards.test.mjs` 新增 list、data 数组、单对象三形态对 `"1, 2"`、`"1,"`、`", 1"`、`"\t, 1"` 的 400 / 0 次 SQL 与单值 `"1"` 原行为不变；原有 400 响应体断言补 `reason`。`npm test` 退出码 0，50 tests / 49 pass / 0 fail / 1 skip。变异（去掉逗号判断）使新测试失败，已恢复。
- 重新生成（backend-only，不带 --verify）：`out-demo01-111-fw-v4`（complete，3/13）、`out-demo02-v4`（blocked，0/12，`G4-no-operation-implemented`）、`out-demo03-v9`（complete，1/15）。
- 风险：逗号拒绝是保守取舍，真实 tenant-id 若含逗号会被拒；仅处理逗号拼接，不处理其它非数字值（留给数据库类型转换，未验证）；未做真库与 `--verify`。

---

# 第三轮复审 A-E2E4-01：header 按观察值类型类别校验（2026-10-19，编码者 Claude Sonnet 5.5）

> 报告：`collector/docs/audit-reports/2026-10-19-code-generator-e2e-fix-reaudit3.md`。以下为实施者自检，未经重新审计。

- 问题：`1abc`、`1 2` 会被 bigint 列转成 1，`abc` 执行 SQL 返回空成功信封。
- 修复（`emit-route.mjs`，新增导出 `headerGuardRules`）：对每个 header，若 Spec `parameter_bindings` 中该 header 的**全部**观察值都匹配 `/^-?\d+$/`，守卫在原规则（缺失/空/全空白/含逗号）之外还要求 trim 后整串匹配同一模式，否则 SQL 之前 400，`reason` 为 `header is missing, empty, multi-valued or not integer-like`；观察值不是整数形态（或无观察值）时保持原规则，不做更多假设。通用逻辑，不含目标字面量。取舍：`-1`、`007`、` 1 `（trim 后）视为整数形态通过；只校验形态，不校验是否合法租户。
- 缺口：`G5-header-required-*` 的 why 写明守卫规则、整数形态要求、“仅校验形态，不校验头值本身是否合法租户”；单对象读 G5 缺口措辞同步。`G5` 说明与路由共用 `headerGuardRules`。
- 测试：`tests/shared-guards.test.mjs` 增至 12 个。三形态下 `1abc`、`1 2`、`abc`、`1,2`、`-`、全角数字（按 latin1 字节形态传入，Fetch 无法承载原始全角字符）→ 400 且 0 次 SQL；`1`、`-1`、`007`、` 1 ` → 通过；非整数观察值（`abc`）时 `1abc` 通过、`1,2` 仍 400；缺口文案断言。`npm test` 退出码 0，52 tests / 51 pass / 0 fail / 1 skip。变异（去掉整数形态校验）使整数形态测试失败，已恢复。
- 重新生成（backend-only，不带 --verify）：`out-demo01-111-fw-v5`（complete，3/13）、`out-demo02-v5`（blocked，0/12，`G4-no-operation-implemented`）、`out-demo03-v10`（complete，1/15）。demo03 get 路由与 v9 的差异仅为守卫块。
- 风险：仍只校验形态；整数形态的上下界、前导零、是否存在该租户均未校验；若真实 tenant-id 观察值全为整数但存在非整数合法值，会被拒；未做真库与 `--verify`。

---

# 第四轮复审 A-E2E5-01/02：守卫判原值 + 规范整数（2026-10-19，编码者 Claude Sonnet 5.5）

> 报告：`collector/docs/audit-reports/2026-10-19-code-generator-e2e-fix-reaudit4.md`。以下为实施者自检，未经重新审计。

- A-E2E5-01：守卫不再 trim 后判整数/逗号，改为对送进 SQL 的原值判断（`headers.get(...) ?? ""`）；`trim()` 只用于判空。`1` 后接 U+00A0 不再通过。
- A-E2E5-02：整数形态改为规范整数 `/^(0|-?[1-9]\d*)$/`（无前导零、`-0`、`+`），观察值判定与请求校验共用同一常量 `CANONICAL_INTEGER`。`-1`、`7`、`0`、超大整数仍形态合法（不校验取值）。
- 缺口 `G5-header-required-*` 与单对象读 G5 缺口 why 同步：规范整数、原值判断、形态合法的未观察取值会查表得空结果或 501。
- 测试：`tests/shared-guards.test.mjs` 三形态下 `01`、`0001`、`-0`、`+1`、`1 `、` 1` 等 → 400 且 0 次 SQL；`1`、`-1`、`7`、`0`、`" 1 "`（外层空白由 Headers 解析去掉）通过。`npm test` 退出码 0，52 tests / 51 pass / 0 fail / 1 skip。变异：恢复 trim 判断、恢复旧正则，各使该测试失败，已恢复。
- 重新生成（backend-only，不带 --verify）：`out-demo01-111-fw-v6`、`out-demo02-v6`、`out-demo03-v11`，结果见最终报告；demo03 get 路由与 v10 的差异仅为守卫块。
- 风险：Spec 观察值本身若非规范整数（如 `01`）则不触发整数校验；不校验取值范围与租户是否存在；未做真库与 `--verify`。

---

# P1-2：iso8601_to_mysql_datetime、server_now、session 来源与写路由（2026-10-19，编码者 Claude Sonnet 5.5，用户授权）

> 背景：`collector/docs/gap-fix-recommendations-2026-10-19.md` P1-2；Spec：`_downstream-trial5/demo01-112-fw`。以下为实施者自检，**未经独立审计**。

## 实现（每项不超过 Spec 证据）

- `iso8601_to_mysql_datetime`：只实现 Spec 观察到的 `naive_wall_clock`（带时区形态仍拒绝，原因“未实现”）。严格 `YYYY-MM-DD HH:mm:ss` + 日历校验，非法 → 400（SQL 前）；同名多值 query（两个 `createTime`）用 `getAll` 取全部，个数必须等于 Spec 绑定数，否则 501 `unsupported request shape`；按出现顺序与 SQL 占位符出现顺序一一绑定（BETWEEN 起/止，只有一个观察样本，缺口 `G5-repeated-query-*`）。`renderStatement` 现按 `statement_order` 取绑定并支持同一占位符多个独立绑定（旧 Spec 无逐语句记录时退回旧行为）。
- `server_now`：新增 `src/lib/clock.ts`（`now()` 可替换）；每个请求取一次时刻，所有占位符共用，按 `transform_args.db_wall_clock_utc_offset_minutes`（DERIVED）格式化为数据库墙钟，毫秒尾随 0 去掉、整秒不带小数（与采集字面量同形，小数秒交给 MySQL 按列精度舍入）；不用 SQL `NOW()`；偏移缺失或 NOT_PROVEN → 拒绝。
- `session`：架构输入新增可选 `session.user_id = { source: "request_header", header }`（`src/architecture.mjs` 校验；`templates/architecture.template.md`；`docs/architecture-session.md`）。无声明 → 拒绝，原因“架构未声明会话来源”，责任归项目组架构输入（不是“未实现”）。有声明 → 从该头读取，缺失/空/全空白/含逗号 → 400（SQL 前）；缺口 `G5-session-source-*`。
- 写路由：逐条自动提交、不加事务；写前读取（`read_before_write_role_unknown`）无行 → 501 `absence response not observed`（NOT_PROVEN）且不执行写；其它角色的读语句拒绝；create 用 `insertId`（`insert_generated_key` OBSERVED）；update/delete 成功 `data:true`（`success_flag_constant` OBSERVED，样本数写入缺口）；body 缺字段 → 400；body 毫秒时间戳（`epoch_ms_to_mysql_datetime`，要求 `utc_offset_minutes`）非数字/非整数串 → 400，不写 NULL；缺口 `G5-write-route-*`。`--verify-session-user <值>` 仅用于验证请求。
- 既有行为收紧：`epoch_ms_to_mysql_datetime` 缺 `utc_offset_minutes` 现在拒绝（以前默默按 0）。

## 命令与结果（真实）

- `npm test`：退出码 0，69 tests / 68 pass / 0 fail / 1 skip（新增 `tests/write-routes.test.mjs`，17 个用例，其中 1 个集成用例读 Run-112 Spec 包）。
- 变异（各自使对应测试失败，已恢复）：放松 ISO 解析/日历校验、server_now 偏移改 0、去 session 守卫、去写前读取缺失行守卫、去同名多值个数校验、去“架构未声明”拒绝、body 毫秒串校验放宽、去成功标志、去 body 缺字段守卫、去读语句角色检查。
- 生成（不带 --verify，输出 `_codegen-trial/`）：`out-demo01-112-p12-session` complete 7/9；`out-demo01-112-p12-nosession` complete 4/12（create/update/delete 因“架构未声明会话来源”被拒，时间范围 page 实现）；`out-demo02-p12` blocked 0/12（`G4-no-operation-implemented`，与此前一致）；`out-demo03-p12` complete 1/15（get 路由与 v11 逐字节相同）。
- 本机库（MySQL 8.4.10，datadir `_localdb/data`，副本库 `cg_demo01_112_w`/`cg_demo01_112_c`，结束后已 DROP；`cg_demo01_112` 校验和 1751551573 与 45 行前后不变；mysqld 已 shutdown，general.log 已删）：
  - `generate --verify --allow-write-verification --verify-session-user 142`（`out-demo01-112-p12-session-verify`）退出 2：install/typecheck/build 退出码均 0，server 启动；delete、create（data=3477）、三个已有 page 形态、时间范围 page 通过；get/update 用例 501，原因是验收用例顺序为 delete(3474) 在先，随后 get/update(3474) 命中已软删行 → 写前读取无行 → 501（符合设计，是验证用例顺序造成的，不是路由缺陷）。
  - 自写驱动（脚本在会话临时目录，不入仓库）19/19：create 返回新 id、行数 +1、creator/updater=会话值、tenant_id=1、create/update_time 在请求前后 DB 墙钟区间内、birthday 与采集中同请求一致；update 字段更新且 update_time 刷新；delete deleted=1 且 updater/update_time 更新；不存在/已删 id 的 update/delete → 501 且 general log 0 条写语句；缺会话头/缺租户头/非规范租户头 → 400 且 0 条 SQL；非法 birthday → 400。general log 里的 INSERT/UPDATE 与采集的 `observed_sql` 同形（如 birthday `'2023-10-01 17:28:51.61'`）。
  - 时间范围 page 响应（副本库只含采集时刻前的 42 行）与 Run-112 未脱敏采集 `captures.json[9]` 的响应体逐字节相同（2784 字节）；单个 createTime → 501，格式错误 → 400。
- 比对用的是 `yudao-contact-20261008-112/evidence/evidence/network/captures.json`（未脱敏）；Spec 包内同名证据已被替换成 `<REDACTED:...>`，不能直接做字节比对。

## 风险与没做的

- 写路径只在本机 MySQL 8.4 单连接下验证；无并发、回滚、失败路径、目标库 8.0.32；会话头可被调用方任意声明（无认证）；`session` 仅支持 `data.user.id` 形态且只有 request_header 一种来源。
- 时间范围起止顺序由出现顺序假定（一个样本）；带时区/T/仅日期形态一律拒绝；`server_now` 偏移是推导值（DERIVED）。
- 批量删除、列表参数展开、前端、文件上传/导出均未做。
- 未经独立审计。

---

# P1-2 独立审计（FAIL）A-P12-01～05 修补（2026-10-19，编码者 Claude Sonnet 5.5）

> 报告：`collector/docs/audit-reports/2026-10-19-code-generator-p12-audit.md`。以下为实施者自检，未经重新审计。

- A-P12-01：body 毫秒时间戳必须是有限安全整数，且按 Spec 偏移换算后的墙钟落在 DATETIME 范围（下界 1000-01-01 00:00:00；上界取到 9999-12-31 23:59:59.499，因为列无小数秒时 ≥.5 毫秒会进位出界），否则 400（SQL 前）；`-1` 等范围内负数合法。所有 body 字段必须是标量（数组/对象 400；null 仅在目标列确认可空时放行）。字符串字段按 `database-schema.json` 的 `varchar/char(n)` 校验长度（按码点计），取不到列长度则不校验并在 `G5-write-route-*` 写明“未校验长度，超长由数据库 STRICT 模式拒绝，表现为 500”。写入列由写语句（INSERT 列表/VALUES 位置、UPDATE SET）解析得到。
- A-P12-02：行为不变（仍发毫秒字面量，不换 NOW()）；`G5-write-route-*` 补“列无小数秒时 MySQL 按列精度舍入，落库时间可能比数据库时钟晚至多约 1 秒（应用时钟 vs 数据库时钟 Spec 无法区分）”。
- A-P12-03：`orderCasesForVerification`：验收用例按 只读 → POST → PUT/PATCH → DELETE 稳定排序，`verifyAgainstDatabase` 内应用；路由 501 策略未放宽。
- A-P12-04：`G5-write-route-*` 按操作实际是否有写前读取区分措辞（create 没有）；`G5-repeated-query-*` 改为“格式非法 400；合法但起止对调按请求顺序查询（通常空结果）”。
- A-P12-05：空白判断改为剥离 `\s`、U+00A0、U+2007、U+FEFF、零宽后为空即缺失；会话头额外要求可见 ASCII（`/^[\x21-\x7e]+$/`）：Node 按 latin1 解码头，UTF-8 NBSP（C2 A0）是 `Â `，不是空白，现在因非 ASCII 被 400。注意：Headers 只能承载 ≤U+00FF 的字符，其它 Unicode 空白无法经线上到达，由源码字符类断言覆盖（`\s` 本身已含 NBSP，故单独删 ` ` 的变异是等价变异）。
- `npm test`：退出码 0，76 tests / 75 pass / 0 fail / 1 skip。变异（各自使对应测试失败，已恢复）：安全整数校验、范围校验、标量检查、长度检查、缺口精度句、验证排序、写前读取措辞、重复 query 措辞、会话可见 ASCII。
- 生成（不带 --verify）：`out-demo01-112-p12b-session` complete 7/9；`out-demo01-112-p12b-nosession` complete 4/12；`out-demo02-p12b` blocked 0/12；`out-demo03-p12b` complete 1/15（get 路由与 `out-demo03-p12` 的差异只有租户头空白判断那一行）。
- 本机库副本 `cg_demo01_112_w`：`generate --verify --allow-write-verification --verify-session-user 9001`（`out-demo01-112-p12b-session-verify`）退出 0，status complete；install/typecheck/build 退出码 0；7 个验收用例全部 passed（顺序已变为 get→page→create→update→delete），10 个被拒/未观察形态负向检查 passed；汇总 verdict 为 `partial`，仅因活性检查未执行（`missing_required: [liveness]`，未提供 `--liveness-mutate/--liveness-undo`，且探针 get(3474) 在 delete 之后已无法作为有效基线）。原始 socket（按字节解块）13/13：1e20、非整数毫秒、数组 name、超长 name、UTF-8 NBSP 会话头（C2 A0 及“1”+C2 A0）→ 400 且 general log 中该表 0 条 Execute；合法 create/update(birthday=-1)/delete 成功；不存在与已删 id → 501 且 0 条写 Execute。
- 清理：副本库已 DROP；`cg_demo01_112` CHECKSUM TABLE 前后均为 1751551573，45 行不变；mysqld 用 `mysqladmin -uroot shutdown` 关闭，33306 无监听、进程消失；general.log、verify 目录的 node_modules 已删，`.env.local` 不存在。
- 风险：活性检查仍未对写路径验证；时间戳上界 .499 的取舍；会话头可见 ASCII 规则对真实会话 id 含空格/非 ASCII 的系统会过严；null 仅在列声明可空时放行，其余 null 一律 400（比旧行为更严）；未经独立审计。

---

# 前端页面：取数请求头、显式空列、不写死数据行（2026-10-19，编码者 Claude Sonnet 5.5；governance-lite：本地 npm test + 一次回归运行，无独立审计）

- 写后读回链已被用户叫停并丢弃，未保留；头守卫与写路径冻结，未改动。
- 页面取数请求带驱动操作的 header 绑定默认值（Spec 观察值，可被架构 `frontend.request_headers` 覆盖），并产生非阻断缺口 `G3-frontend-header-default-<头名>`；驱动操作若绑定 session 来源则拒绝生成页面（未声明会话来源 / 页面不得写死会话用户）。
- 无法证明来源的列：表头与单元格都带 `data-unbound-column` / `title="来源未证明"`，单元格保留 `data-field-unprovable`（verify 的判据未改）。数据行里对不上响应字段的单元格以列位置（`x<横坐标>`）标识，不再把采集到的值（如格式化日期）当表头写进页面。
- 缺陷修复：Spec 里重复区域内被采集到的 `<tr>` 子区域（样本数据行）原来被逐字写进页面（28 处 `REDACTED` 即来自这些行的名字/简介）；现在不渲染，只记偏差 `repeated_row_regions_not_rendered`。剩余 1 处 `REDACTED` 是页头某控件的 aria-label（静态外壳文案，非数据行）。
- verify 的 frontend_render 两处修正（判据本身未放宽）：① 对比用的接口请求带页面同样的 header（否则被头守卫 400）；② 静态原文清单排除重复区域内的行子区域（否则是在要求页面写死样本数据）；“已证明字段必须渲染”只统计页面驱动操作自己的重复结构（侧边栏菜单字段来自另一个未生成的接口）。
- `npm test`（见最终报告）；不启用前端的架构生成的 `project/` 与 `out-demo01-112-count-session` 逐文件相同。
- 本机库只读 `generate --verify`（`out-demo01-112-fe2-verify`）：退出 0，summary verdict passed，frontend_render passed（20 行 = 接口 20 行，首行 id=3476），读活性 passed；库校验和前后均为 3448341657。
- 限制：Spec 只证明了 `id` 一列的数据绑定（名字/性别/简介等的值相等旁证未被证实，采集文本还被脱敏），所以页面只渲染编号，其余列留空或不出现，名字（own-r112-*）不会显示；行内操作控件不在页面上；demo02、demo03 的 Spec 取数操作未生成，整页拒绝。

---

# 功能性页面生成（`frontend.mode: "functional"`）（2026-10-19，编码者 Claude Sonnet 5.5；governance-lite：本地 npm test + 回归运行，无独立审计）

- 新增 `emit-functional-page.mjs`：由已生成的后端操作派生查询/重置/分页/新增/修改/删除（批量删除仅在有对应已生成操作时渲染，目前没有）的 CRUD 页面；未生成的操作不渲染控件并写 `G3-functional-*` 缺口；会话头必须由架构 `frontend.request_headers` 显式给值（配置值，非登录用户）。说明见 `docs/frontend-functional.md`。默认 `visual` 模式输出与之前逐文件相同（回归已验证）。
- 本机库副本 `cg_demo01_fn` 上的 Playwright 端到端 22/22 通过：列表、按名字/性别/创建时间区间查询、组合查询不发请求、重置、翻页、新增→修改→删除；general log 里 INSERT/UPDATE 带标记、会话值 9001、tenant_id=1，删除后 deleted=1。副本库已 DROP，原库 `cg_demo01_112` 校验和仍为 3448341657。
- 限制：无失败文案、无登录、一次一个过滤条件、列头文案按列序对应；批量删除待 spec-analyzer 提供 delete-list 的可生成 Spec。

---

# 批量删除：列表参数展开 `comma_list_to_in_list`（2026-10-20，编码者 Claude Sonnet 5.5；governance-lite：本地 npm test + 回归运行，无独立审计）

- 路由：请求侧变换 `comma_list_to_in_list`（仅 query 来源）。按分隔符拆分、逐元素 trim，元素类型沿用被绑定列（整数列 → 复用规范整数判定）；`IN (?, ?, …)` 个数由请求决定。SQL 之前 400：空/空白/空元素/非规范整数/重复/超安全整数/多值参数/超上限（默认 100，架构可选 `list_limits.max_elements` 覆盖；上限是生成器的保守取值，不是目标行为）。缺参数由已有的请求形状守卫返回 501（冻结行为，未改）。写前读取行数必须等于元素数才执行写；0 行或部分存在 → 501 `absence response not observed`，不做部分写。头守卫、`server_now`、会话来源沿用已有机制。
- 缺口 `G5-list-param-<op>`（observed_length、元素类型、上限、重复/空/部分存在均为生成器取舍）；`G5-write-route-<op>` 补批量语义。
- 功能性页面：批量删除操作有 Spec 列表绑定时渲染行首复选框（`data-action="select-row"`）和“批量删除”按钮（`data-action="batch-delete"`，未选中禁用，成功后刷新并清空选择，参数名取列表绑定的 source_path），不再有 `G3-functional-batch-delete-missing`。
- 验证：`npm test` 104 tests / 103 pass / 0 fail / 1 skip；变异（去掉行数等于元素数、重复检查、上限、规范整数检查、空元素检查、占位符个数、页面写死 ids）各使对应测试失败。副本库 Playwright 端到端 21/21（新增两条→勾选→批量删除→deleted=1、updater=9001、update_time 为当前时间；general log 的 SELECT/UPDATE IN 列表与 tenant_id=1；空/重复/abc/空元素→400 且 0 次 Execute；存在+不存在→501 且存在的行未删、只有 SELECT；缺会话头→400）。副本库已 DROP，`cg_demo01_112` 校验和仍为 3448341657。
- 限制：Spec 只观察到长度 2；失败路径与部分存在的目标行为未观察（NOT_PROVEN）；仅 query 来源与整数列；单次请求内无事务（逐条自动提交，沿用 Spec）。

---

# demo03 Run-116 只读 verify 的两个发现（2026-10-20，编码者 Claude Sonnet 5.5；governance-lite）

- 形状 `…page-shape-ae60b9a597e2`（`description=准备数据`）缺 `data.list`、total=0：**根因在 Spec 契约，不在生成器**。该形状的 database-operations 只有一条 `SELECT COUNT(*) … AND (description = :query_description)`（目标用的是等值 `=`，不是 LIKE；采集字面量 `'准备数据'` 在目标上没有命中行，所以目标没有执行列表查询），`response_mappings` 只有 `COUNT(*)>data.total`，`result_assembly` 根是对象 `data`，没有 `data.list` 的语句或映射，`unmapped_response_paths` 为空，却标了 `binding_complete`。生成器如实照做。副本库实测：`description = '准备数据'` 命中 0 行，`LIKE '%准备数据%'` 命中 24 行（种子描述是 `<p>准备数据 seed 测试</p>`）；total=0 与 Spec 一致。若在生成器里补 list，就必须编造一条未观察的列表 SQL，按约定停下，退回 spec-analyzer：空数组/未执行列表查询的形状不应判 binding_complete（或应提供 list 的响应映射与语句）。
- verify 的 `refused:head` 失败是验证器缺陷：对非 GET 方法（含 HEAD）一律带请求体 `{}`，fetch 对 HEAD/GET/OPTIONS 带 body 直接抛 TypeError，被记成“请求异常”。已改为 GET/HEAD/OPTIONS 不带 body（其它方法不变），判据未放宽（HEAD 返回 2xx 仍判失败，404/405 判“被拒绝”）；补测试与变异。
- 复验（`out-demo03-116-fn2-verify`，副本库 `cg_demo03_116`，只读）：除上述 ae60 形状外其余 acceptance_case 全部 passed，`refused:head` passed，功能性页面渲染 passed。副本库已 DROP；`cg_demo01_112` 校验和 3448341657 未变。

---

# 多 INSERT：`last_insert_id_of_statement` 绑定（2026-10-20，编码者 Claude Sonnet 5.5，自报，未核实；governance-lite：本地 npm test + 一次回归，无独立审计）

- 路由（`emit-route.mjs`）：同一操作内后续 INSERT 的占位符（spec-analyzer 产出 `{source:"server", transform:"last_insert_id_of_statement", from_statement_order, table, placeholder}`）绑定为主 INSERT 的 `write<N>.insertId`；按 `statement_order` 先主后子，响应 `data` 沿用已有 `insert_generated_key`（也是主 INSERT 的 insertId）。单 INSERT 操作的生成物不变（黄金文件逐字节断言）。
- 拒绝（`refusalReasons`，不编造）：缺 `from_statement_order`；指向不存在的语句、非 INSERT、或不早于使用方语句；使用方语句不存在/非 INSERT/绑定缺 `statement_order`；同一操作内多个不同的主 INSERT；占位符无绑定（既有 unresolved 拒绝）。
- 连带修复：Spec 的 body 路径是展平记法（`demo03courses[0].name`、`demo03grade.name`），原先按字面键 `body["demo03courses[0].name"]` 取值，对真实嵌套请求体必然 400。现多段路径按段取嵌套值（emit `bodyAt(body, [...])`，沿途缺失/类型不符 -> undefined -> 400）；单段路径仍是 `body["x"]`，既有生成物不变。
- 事务：沿用现状（`runWrite` 逐条 autocommit，无事务工具），未引入新机制。多语句中途失败会半写（失败路径未采集，NOT_PROVEN），已写入 `G5-write-route-<op>` 缺口。
- 验证：`npm test` 112 tests / 111 pass / 0 fail / 1 skip（新增 `tests/multi-insert.test.mjs` 7 项）；变异：去掉“from 须早于使用方”校验、把 insertId 换成固定值，各使 1 个测试失败，已恢复。
- 真实验证（demo03 Run-116 Spec 包重新生成到 `_codegen-trial/out-demo03-116-pk`，本机 MySQL 8.4 临时库 `d03pk`，种子 26 行学生）：POST create（采集请求体，`x-session-user-id: 9001`、`tenant-id: 1`）-> `{"code":0,"msg":"","data":122}`，学生新增 1 行（id=122），课程 1 行与班级 1 行的 `student_id` 均为 122，其余字段与采集一致（creator/updater=9001，tenant_id=1，create/update_time 为服务器时间）。缺课程数组 -> 400 且库不变（27 行学生）。服务与 mysqld 已按 pid 停止，`d03pk` 保留在 `_localdb` 数据目录（临时库）。
- 局限：课程/班级表的 DDL 由 database-schema 手写（`ddl03.sql` 只有学生表），仅用于本机临时库；功能性页面（`emit-functional-page.mjs`）对嵌套 body 路径的表单/请求体构造本次未改未验证。

---

# 写操作的无关内部读（`read_after_write`）可省略（2026-10-20，编码者 Claude Sonnet 5.5，自报，未核实；governance-lite：本地 npm test + 一次回归，无独立审计）

- 起因：demo03 Run-118 的 update 被拒绝（读语句 #2/#4 角色 `read_after_write` 的组装形态未实现）。这些读是服务端内部读，结果不进响应、也不是后续写语句的绑定来源。
- 规则（`emit-route.mjs` `skippableInternalReads`）：仅当 `read_after_write` 的 SELECT 同时满足 (a) `result_assembly` 任一 `*statement_order*` 字段不引用、(b) `response_mappings` / `response_derived_mappings` / `pagination` 不引用、(c) 任何 `parameter_bindings` 的 `from_statement_order` 等字段不引用（绑定自身的 `statement_order` 不算）才省略；任何引用即保持原拒绝。其他角色、无写语句的操作不变；`read_before_write` 的处理（缺行 501）未改。
- 可见性：路由里加注释 `跳过 statement_order N：…`；`G5-write-route-<op>` 缺口写明“内部读 read_after_write #N 未执行……读副作用 NOT_PROVEN”；implementation-map 的 `statements` 只列实际生成的语句。被省略语句自身的绑定一并剔除（不为它生成 body 校验）。
- 验证：`npm test` 118 tests / 117 pass / 0 fail / 1 skip（新增 `tests/internal-read.test.mjs` 6 项，含多 INSERT 黄金文件 `fixtures/golden/multi-insert-route.ts`，由 HEAD 代码生成）；变异：分别去掉 result_assembly、响应映射、后续绑定三项引用检查，各使对应 1 个测试失败，已恢复。
- 真实验证（Run-118 Spec -> `_codegen-trial/out-demo03-118-up`，本机 MySQL 8.4 库 `d03up`，端口 3979）：create 返回 `data:122`；用采集的 update 请求体（id/子表 id 换成新建行 122/32/19）PUT -> `{"code":0,"msg":"","data":true}`，学生/课程/班级行按请求更新，update_time 为服务器时间，受保护的学生 52、课程 31、班级 18 未变；GET get?id=122 回读与更新一致。
- 已知局限：updater 写入的是请求体 `demo03courses[0].updater`（采集值 142），而不是会话头 9001——这是 Spec 的绑定（`body demo03courses[0].updater`），生成器照做；是否应绑会话用户属 spec-analyzer 范围。受保护的课程 31/班级 18 是为验证在本机库手工插入的行。服务与 mysqld 已按 pid 停止，`d03up` 保留在 `_localdb`。

---

# 功能性页面：主子表嵌套请求体表单（2026-10-20，编码者 Claude Sonnet 5.5，自报，未核实；governance-lite：本地 npm test + 一次回归，无独立审计）

- 起因：demo03 Run-118 页面把 `demo03courses`/`demo03grade`（Spec body 里的 array/object 参数）渲染成两个字符串文本框，提交形状与 create 路由（按段取 `demo03courses[0].name` 等）不符，页面无法新增主子表数据。
- 改动（仅 `src/adapters/nextjs-mysql/emit-functional-page.mjs`）：表单字段派生时，若 body 参数在数据库契约里有展平路径绑定（`name[`/`name.` 前缀），改为按展平路径渲染叶子输入（标签用路径，字段带 `path` 段数组：`[n]` 是数组下标，其余对象键，规则同 `emit-route.mjs` 的 `bodyRef`）；叶子 kind 沿用现有推断（日期转换绑定→datetime，示例值是数字→number，长文本→textarea，其余 text）。仅当存在嵌套叶子时才把 `setAtPath`/`valueAtPath`/`buildRequestBody`（导出常量 `NESTED_BODY_HELPERS_SOURCE`，纯函数，可测）内联进页面；单表页面不含这些代码。头守卫与写路由语义未改。
- 修改（update）：Spec 里没有可用的子表读取路由（`demo03-course/list-by-student-id`、`demo03-grade/get-by-student-id` 的 `database_binding_complete=false`，被生成器拒绝），子表 id/studentId 无从回填；页面不编造，把所有嵌套叶子列为必填输入，标签注明“需手工提供，Spec 未采集到子表读取”，并记缺口 `G3-functional-update-child-ids-manual`。主键仍取扁平 `id`（嵌套的 `.id` 不会被误当主键）。
- 验证：`npm test` 124 tests / 123 pass / 0 fail / 1 skip（新增 `tests/functional-page-nested.test.mjs` 6 项，夹具 `tests/fixtures/functional-nested-fixture.mjs`，黄金文件 `tests/fixtures/golden/functional-page-flat.tsx` 由 HEAD 代码生成）；变异：去掉数组下标处理（`[]`→`{}`）、去掉对象键拆分（不按 `.` 拆）、构造时不用 path，各使对应测试失败，已恢复。demo01 Run-117 Spec 改动前后 `page.tsx` 逐字节相同（`cmp`）。
- 真实验证（Run-118 Spec -> `_codegen-trial/out-demo03-118-v3`，`npm install && npm run build` 通过；本机 MySQL 8.4 库 `d118x`，端口 3980）：用页面内联的同一 `buildRequestBody` 与页面 CONFIG 构造请求体 POST create -> `{"code":0,"data":147}`，学生/课程/班级各新增 1 行且 student_id 一致，creator=9001；用 update 字段构造含手工子表 id（131/113/studentId 147）的请求体 PUT -> `data:true`，三表行已更新。服务与 mysqld 已按 pid 停止，`d118x` 保留在 `_localdb`。
- 局限：浏览器内真实点击未由本次验证（由使用者做）；create 的 `courses[0].score` 示例是字符串 "90"，故为文本框并发字符串（忠实于采集）；update 里所有嵌套叶子都需手工填，填错的子表 id 按路由原样定位/写入；多子表行（`[1]`…）页面只渲染 Spec 绑定到的下标（目前只有 `[0]`）。

---

# 功能性页面：多个读操作时的主表对象读选择 + 子表读取回填修改表单（2026-10-20，编码者 Claude Sonnet 5.5，自报，未核实；governance-lite）

- 根因（已复现）：Spec 新增两个子表读取后，单对象读候选有 2 个（`get?id`、`grade/get-by-student-id`），旧代码取 `apis.find` 的第一个，抢到了子表读取；其参数绑定列 `student_id` 不在列表字段里 → `pkField=null` → 修改/删除/批删控件全部取消（v4 缺口 `G3-functional-update/delete/batch-delete-missing`）。
- 改动（仅 `src/adapters/nextjs-mysql/emit-functional-page.mjs`）：(1) 主表对象读 = 先按外键证据排除子表读取（读的表+参数列恰是 create 里以主 INSERT 生成键 `last_insert_id_of_statement` 填充的外键列），再按“返回字段与列表字段的重合数”取唯一最高；并列最高不猜，记 `G3-functional-get-ambiguous`，修改/删除/批删不渲染。(2) 子表回填：update 叶子按其占位符在 UPDATE/SELECT 的 `列 = :占位符` 定位到子表（同一参数下取叶子落点最多的唯一表），子表读取 = 读该表、参数列为上述外键列且父表是主表的读操作；参数值取行主键，返回字段按数据库列对应到叶子；数组响应取 `[0]`，读取失败/空数组时叶子留空仍可手工填。无外键证据则不回填、回退“需手工提供”；记 `G3-functional-update-child-backfill`（推导而非 DDL 外键，只回填第 1 行）。
- 验证：`npm test` 130 tests / 129 pass / 0 fail / 1 skip（新增 `tests/functional-page-children.test.mjs` 6 项，夹具 `tests/fixtures/functional-children-fixture.mjs`）；变异：去掉“唯一最高”、去掉“排除子表读”各使测试失败，已恢复。demo01 Run-117 Spec 改动前后整个包 `diff -r` 仅 package_id/时间戳不同，`page.tsx` 逐字节相同。
- 真实验证（Run-118 Spec -> `_codegen-trial/out-demo03-118-v5`）：edit/delete/batch-delete 控件在，缺口无 `*-update/delete/batch-delete-missing`；`npm install && npm run build` 通过；本机库 `d118y`（端口 3981，服务与 mysqld 已按 pid 停）两个子表读取 `studentId=146` 响应与采集 capture 一致（`deleted` 除外，见局限），不存在的 studentId 返回 `data:[]`。
- 局限：浏览器点击回填未由本次验证；本机库 BIT(1) 列 `deleted` 经 mysql2 序列化成 `{"type":"Buffer","data":[0]}`，采集是 `false`（既有响应映射 identity 问题，非本次引入，未改）；子表回填只支持下标 `[0]`；回填依赖 create 的外键推导证据。

## 写前读方向修正（重名检查，2026-10-21，未提交）

- 根因：INSERT/UPDATE 前、WHERE 与写语句绑定同一组值的 SELECT（demo02 的 `parent_id=? AND name=?`）是重名检查，采集观察到"没命中"后继续写；旧守卫按 update/delete 的目标键读取处理（没命中 → 501），create 永远 501，update 因同样的重名读取也 501。get/delete 本身没问题（replay 里它们 501 只因为 id=97 从未被 create 建出）。
- 修复（`emit-route.mjs`）：`isDuplicateCheckRead` 由 Spec 结构判定（WHERE 只有 `列=:占位符/数字` 合取项；至少一个非 header 占位符与写语句写入同表同列且同绑定来源；其余占位符须是写语句 WHERE 里已有的条件；无聚合）。命中 → 501 "duplicate response not observed"，没命中 → 继续写。仅 INSERT 的操作里判定不了方向的前置读 → 拒绝生成；含 UPDATE/DELETE 的操作其余前置读沿用原 absence 守卫。
- 验证：`tests/duplicate-check.test.mjs` 6 个用例；3 个变异（方向反转、去掉同绑定来源条件、去掉同列条件）均使测试失败后恢复；npm test 136 个：135 pass、1 skip、0 fail。demo02-17 Spec 重新生成 out-demo02-17-v2 并回放 6 个请求：状态全 200，create 96/97、update/delete data=true 与采集一致，get 仅 createTime 不同；种子 10 行未被改动；重名 create 返回 501。

## 功能性页面支持无分页列表（2026-10-21，编码者 Claude Sonnet 5.5，自报，未核实；未提交）

- 根因：demo02 的 list 没有分页参数、响应 data 是数组，旧代码只认“pageNo+pageSize + data.list”的驱动，页面被阻断（`G3-frontend-not-generated`）。
- 改动（`src/adapters/nextjs-mysql/emit-functional-page.mjs`）：没有分页驱动时，退用无参数数组列表读（列 = `data[].<字段>`）；页面按 `paged` 开关生成取数/翻页/总数代码，无分页时不渲染；过滤形状与重置沿用原规则；缺口 `G3-functional-flat-list-for-tree`。两种驱动都没有（或无参数数组读并列）仍拒绝。
- 验证：新增 `tests/functional-page-flat-list.test.mjs` 5 项；变异（无分页当分页、去掉形状一致校验、无分页分支不置 paged=false）均使测试失败后恢复；npm test 141 个：140 pass、1 skip、0 fail；demo01-120、demo03-118 重新生成，`project/src` 与 out-demo01-120-fn、out-demo03-118-v7 `diff -r` 无差异。demo02 Run-119 Spec -> `_codegen-trial/out-demo02-119-fe2`：`npm install && npm run build` 通过；page.tsx 含 search/reset/create/edit/delete，无 pager；本机库 d02p（端口 3984，服务已按 pid 停；mysqld 为既有进程，未动）页面返回 200，按 CONFIG 路径请求 list（无参数）、`parentId=0`、`name=11`、`createTime` 均 200，`name+parentId` 组合 501。
- 局限：浏览器点击未由本次验证；树表只做扁平展示；无分页列表的 CONFIG 不含总数/页码。

## 2026-10-22 T3：三目标 `generate --verify` 全量验证

- 配置与脚本（目标约定都在仓库外）：`output/collector-runs/_downstream-trial35/`（`run-verify.sh`、`rebuild-db.sh`、`precond-demo0{1,2}.sql`、各目标 `gen-*.out/err/exit`）。每个目标验证前用 DDL+种子重建本机库（d121v/d119v/d118v），`--allow-write-verification` 开启写用例，liveness 用可逆 UPDATE（`CONCAT(.., '~lv')` / `REPLACE`）。
- 结果（第 3 轮，修复后）：demo01 Run-121 / demo02 Run-119 / demo03 Run-118 的 `validation/results.json` verdict 均为 `passed`，`missing_required` 为空；验收用例 9/8/12 条全部 200 通过，无 501；liveness 三目标均“改动后变化、撤销后恢复”。
- 发现并修复的真缺陷：
  1. 生成工程数据库层把 BIT(1) 当 Buffer，响应里成 `{"type":"Buffer","data":[0]}`（demo03 子表 `deleted`），与 Spec 样本布尔不一致。修复：`scaffold.mjs` 连接池加 `typeCast`，仅 BIT(1) → 布尔。
  2. 功能性页面检查只认 `data.list`，demo02 非分页列表（`data` 为数组）取不到行数而判失败。修复：`verify.mjs` 新增导出 `responseRowCount`。
  3. 活性探针取“第一个通过的读用例”，但写用例已先把其目标行软删（501），基线无效致 liveness 失败。修复：新增 `pickLivenessProbe`，在候选读用例里选当前基线有效且含声明业务路径者；全无有效时仍沿用第一个候选使其以“基线无效”判失败，不静默变 not_run。
- 非缺陷（验证数据前置不足，用 `precond-*.sql` 补，不放宽验证）：用例读/改/删的行（demo01 3574-3576、demo02 100 及更新用例要求的父级 99）由原采集运行自己创建，种子里没有；缺它们时路由返回 501“absence not observed”，用例按预期状态 200 判失败是正确的。
- 测试：新增 `tests/verify-bit-rowcount.test.mjs` 5 项，4 个变异均使其失败后恢复；`npm test` 全量 146 项（145 通过，1 跳过，0 失败）。

## 2026-10-22 T4：功能性页面组合查询缺口文字修正

- 根因：页面运行时本就支持已采集的组合（`CONFIG.shapes` 含多参数形状，`search()` 精确匹配），只是缺口文字陈旧：`G3-functional-filter-skipped-*` 写“页面不渲染查询项/组合不可用”，`G3-functional-filter-single-shape` 写“都是单参数形状”，与 Run-122 的 Spec（name+sex、createTime+name）不符。
- 改动：`emit-functional-page.mjs` 仅改缺口——有多参数形状时记 `G3-functional-filter-combinations`（列出已观察组合，未采集组合 NOT_PROVEN，非阻断），否则保留 `single-shape`；page.tsx 生成逻辑未动。
- 验证：`functional-page.test.mjs` 新增/改写 3 项（含执行页面 `search()` 的命中/未命中），`functional-page-flat-list.test.mjs` 1 项断言更新；3 个变异均使测试失败后恢复；`npm test` 148 项（147 通过，1 跳过，0 失败）。Run-122 Spec 重新生成到 `_codegen-trial/out-demo01-122-fn2`：page.tsx 及 project/src 与 out-demo01-122-fn 逐字节相同，缺口更新。demo01-121、demo03-118 重新生成：`project/src` 除 `lib/db.ts` 外与已交付目录相同，`db.ts` 差异来自 T3 尚未提交的 `scaffold.mjs` BIT(1) typeCast（非本任务）。


## 2026-10-22 T5-C：语句适用条件（applies_when）与子表多行

- 缺陷：用旧 Spec（Run-124 含单行、两行课程两种新增）生成的 create 路由对 4 条语句无条件顺序执行，两行请求写 3 条课程，单行请求因 `demo03courses[1]` 必填校验 400。
- 改动：`emit-route.mjs` 新增 `statementAppliesPlan`（读 spec-analyzer 的语句字段 `applies_when`，basis=observed_request_body_array_length）。带条件的写语句：路由先取各 array_path 的数组长度（非数组→400），长度不在 `all_observed_lengths` → 501 `{error:"unobserved array length", evidence_level:"NOT_PROVEN"}`（不执行任何 SQL）；其余语句按原顺序执行，条件语句包在 `if (applies<order>)`，主键传播（`write0.insertId`）不变；只被条件语句使用的 body 字段（含时间转换校验）仅在所属语句适用时才校验。保守拒绝：条件语句是读语句、条件格式不合法、主键来源语句（被 last_insert_id 引用）带条件。`generate-run.mjs`：`G5-write-route-<op>` 缺口加“数组长度只在观察到的长度集合内支持，其它长度 501（NOT_PROVEN）”。`emit-functional-page.mjs`：create 表单里带 applies_when 数组、下标 > 0 的叶子带 `optionalGroup`（标签“可选”），行数不超过 all_observed_lengths 最大值；`NESTED_BODY_HELPERS_OPTIONAL_SOURCE`（仅含可选行时内联）整行留空→省略、半填→“该行字段需全部填写”、跳行→提示；缺口 `G3-functional-create-optional-rows`；修改表单不变。
- 测试：新增 `tests/applies-when.test.mjs` 11 项（路由生成/1 行/2 行/501/校验分条件/无 applies_when 不变；页面可选行、行数上限、请求体构造）；3 个变异（条件恒真、去掉 501 分支、页面空行不省略）均使其失败后恢复；`npm test` 全量 159 项（158 通过，1 跳过，0 失败）。
- 回归：demo01 Run-121 / demo02 Run-119 / demo03 Run-118 Spec 重新生成，`project/` 与已交付 out-demo01-121-fn / out-demo02-119-fe2 / out-demo03-118-v7 逐字节相同，仅 `src/lib/db.ts`（工作区 T3 的 BIT typeCast）与构建产物 `next-env.d.ts` 不同。
- 真实验证：新 Spec（spec-analyzer 重新 analyze Run-124）生成 `_codegen-trial/out-demo03-124-v2`，build 通过；本机库 d124 回放 Run-124 33 项：same 11、tolerated_only 22、other_diff 0、status_diff 0；两次 create 都 200 且响应相同；SQL：单行请求 1 条课程、两行请求 2 条课程（一条多行 INSERT）、班级各 1 条，student_id 指向 199/200；3 行与 0 行请求均 501 且库行数不变；受保护 52/31/18 不变。前置种子 `_downstream-trial41/precond-demo03.sql` 由 baseline-before + 首批读响应重建。
- 未验证/限制：页面（浏览器）里可选行的交互未在浏览器验证，仅测请求体构造；条件语句为读语句、多数组交叉条件未实现（拒绝）；失败路径、并发、回滚仍无观察。

## 事务语义：Spec 标 `single_transaction` 的写操作同连接同事务（2026-10-22，计划 T-A；编码者自检，尚未独立审计）

- 改动：`scaffold.mjs` 的 `lib/db.ts` 新增 `withTransaction(fn)` / `Rollback` / `Executor`（`getConnection → beginTransaction → fn(conn) → commit`；`fn` 抛错或 `commit` 失败 → `rollback` 后重抛；`fn` 返回 `Rollback` → `rollback` 后返回其响应；`release()` 在 `finally`，总在 `commit/rollback` 之后；`rollback` 自身失败则 `destroy()` 不放回池）。`runQuery/runWrite` 增加可选第 4 参数 `conn`，不传时行为不变（连接池逐条自动提交）。`emit-route.mjs`：`operation.transaction.mode === "single_transaction"` 且含写语句时，把本次命中的全部语句（写前读、`applies_when` 条件语句、使用 `write0.insertId` 的后续语句）和响应组装放进 `withTransaction`，每条语句传同一个 `conn`；写前读未命中 / 重名命中的 501 守卫以 `return new Rollback(Response.json(...))` 返回（先回滚再释放）。请求体校验、请求形态 501、数组长度 501 仍在取连接之前（不占连接、无事务）。`autocommit_each_statement`、没有 `transaction` 字段、没有写语句的操作：路由文件与改动前逐字节相同。`generate-run.mjs`：`G5-write-route-<op>` 缺口按事务模式写准确表述（single_transaction：同一事务，语句中途失败回滚**未观察 NOT_PROVEN**；autocommit_each_statement：逐条自动提交，与观察一致；其它：事务行为 NOT_PROVEN）。本文件前面各段里“逐条自动提交、不加事务 / 多语句中途失败会半写”的说法对 `single_transaction` 操作已被本段取代。
- 取舍：`db.ts` 对所有目标都新增事务辅助（同一份模板，demo01/demo02 的路由文件不变）；不设置隔离级别（沿用数据库默认，目标未观察）；`Rollback` 用返回值而非异常，避免把 501 当成 500。
- 测试：新增 `tests/transaction.test.mjs` 15 项（生成物事务包装与 `conn` 传递、501 以 Rollback 返回、autocommit/无字段逐字节相同；用真实生成的 `db.ts` + 假 mysql2 驱动桩验证 begin/execute/commit/rollback/release 顺序：成功、第 1/2/3 条语句失败、写前读 501、读后第 2 条写失败、commit 失败、rollback 失败（destroy）、begin 失败、校验失败不取连接、条件语句同连接取 insertId、autocommit 路由走连接池）。`npm test`：开工前 159 项/158 通过/1 跳过 → 174/173/1。
- 变异（均使 `transaction.test.mjs` 失败，之后恢复）：去掉全部 rollback（5 项失败）、去掉 commit（4）、写前读在事务外（3）、501 返回后不回滚就释放（1）、`applies_when` 语句不传 conn 落在事务外（5）、release 先于 rollback（3）。
- 真实库故障注入（`output/collector-runs/_downstream-trial47/`，库 dta126 = ddl03+ddl03_sub+seed_126，触发器 `SIGNAL SQLSTATE '45000'`，每个场景后撤销；对照旧生成物 `out-demo03-126-fn`，新 `out-demo03-126-tx`）：旧版半写——create(1 行课程) grade INSERT 失败后学生 25→26、课程 25→26；create(2 行) 失败后学生 +1；course INSERT 失败后学生 +1；update 在 course/grade UPDATE 失败后前面的 UPDATE 已落库；delete/delete-list 在 course/grade 软删失败后学生已被软删。新版：9 个注入场景（create 1 行/2 行/课程 INSERT 失败；update 第 3、4 条写；delete 第 3、4 条语句；delete-list 第 3、4 条语句）均返回 500 `{"error":"internal error"}`，三表的行数、deleted 数与全列指纹（含 update_time）与注入前完全一致；对照无触发器的成功 create 新增 1/1/1 行。
- 回放与验证：`out-demo03-126-tx` 在重建库 dta126v 回放 Run-126：total=33 same=28 tolerated_only=5 other_diff=0 status_diff=0；`generate --verify`（liveness 的变异/撤销 SQL 保住 update_time）requests=12、liveness=passed、verdict=passed。`out-demo01-125-tx`、`out-demo02-127-tx` 与已交付 `out-demo01-125-fn`、`out-demo02-127-fe` 的 `project/src` 仅 `lib/db.ts` 不同；对 `demo02-119-spec`、`demo03-118-spec`、`demo01-125-spec`、`demo02-127-spec`，改动前（HEAD 79ade4d）与改动后各生成一次 `project/src`：autocommit 目标仅 `db.ts` 不同，demo03-118 的 4 个写路由与 `db.ts` 不同。
- 未验证/限制：隔离级别、写前读与写的锁行为、并发（`connectionLimit` 为 8，事务占用连接直到结束）；原系统语句中途失败时是否回滚**未观察**（触发器只证明本机副本上第 N 条失败则此前写入消失，不证明原系统）；`--verify` 不覆盖回滚；501 守卫正文不是原系统响应（原系统“不存在”返回业务码 1001201007，见 collector 计划 §1）；提交失败后的 rollback 与 rollback 失败走 destroy 只用驱动桩验证，未在真实库上构造。
