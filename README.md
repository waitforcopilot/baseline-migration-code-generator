# code-generator：第三阶段目标代码生产迁移与开发

## 一个指令完成全链任务

在已安装 Skill 的 Agent 中输入：`$clone-website <目标网站 URL>`。由同一个 `clone-website` Skill 依次调用 collector → spec-analyzer → code-generator，自动准备已有信息能够确定的输入并传递产物；仅对缺失的业务范围、访问授权或项目组架构等必要信息提问。

Skill 有两种模式：`collector-only`（只要求采集/运行 collector 时，只执行 collector 并验证证据包，到 `collector_run_complete`/`collector_run_blocked`/`collector_run_needs_input` 即停止，不创建 architecture 输入、不调用 spec-analyzer 或 code-generator）和 `full-chain`（collector 采集且 `verify-package` 通过后才进入下一阶段）。Run 根目录布局为 `inputs/`、`logs/`、`evidence/`（及 full-chain 的 `spec/`、`code/`）与 `执行结果.md`；日志和报告不得写入已 seal 的包目录。

统一入口定义见 [clone-website Skill](skills/clone-website/SKILL.md)（该相对链接适用于三个仓库并列的 Baseline 工作区）。Skill 源文件统一维护在 code-generator 仓库，安装到宿主 Skill 目录后使用；本应用单独运行不依赖 Skill 或兄弟源码。下文 CLI 命令仍是本应用的独立入口，也是 Skill 调用的内部接口。

验收分母是客户确认的核心业务功能清单；系统管理、登录、权限、角色、菜单、系统日志不计入该范围，必要运行依赖仍须处理。界面不要求 100% 高保真。Skill 不自动切换模型，不改变角色权限，也不将文件生成成功视为业务验收通过。实际支持范围及缺口以当前候选和本次验证为准。

## 角色、输入输出与执行入口

| 工作 | 默认模型 |
|---|---|
| 实现与复杂修复 | Claude Opus 5 |
| 常规批量修复与补测 | Claude Sonnet 5 |
| 冻结候选的正式执行 | Composer 2.5 |
| 独立审计 | Grok 4.7（Cursor） |
| 视觉第二复核 | Grok 4.6 |

完整角色权限、模型身份核对、候选交接及本项目输入/输出要求见 [角色与模型策略](docs/role-model-policy.md)。该文件保存在本仓库内，单独搬移仍可使用。模型由宿主选择；本文不能自动切换或证明模型身份，未能确认时必须标明“未核实”。

本阶段只读输入指定 spec-package 与 architecture.json，输出 code-package。正式执行 adapters / inspect / generate 及授权的 --verify；不得访问原站补证、回写 Spec 或用失败验证宣称通过。

运行命令见下方“实际可用的安装 / 运行 / 测试命令”；输出布局是交付要求，是否实际产出以本次清单、缺口及独立审计为准。编码自测不等于正式验收，正式执行者和产物作者均不签署自身候选的独立 PASS。

## 目标及现有骨架审计

消费Spec包和项目组架构输入，输出前后端目标工程。目标骨架在本阶段初始化；阶段1/2不依赖它。
原文档未说明旧Next.js生成器的局限、前端实现如何迁移、架构适配点及运行验证归属，容易让Opus直接搬回旧全链编排。本版明确先迁移已有适配能力，再按项目组要求扩展；不宣称已支持任意框架。

## 迁移清单（路径相对旧仓库）

| 来源 | 处理方式与目标位置 | 边界 |
|---|---|---|
| `src/`、`public/`、`components.json`、Next/TS/PostCSS/ESLint配置及package文件 | 审查后作为 `src/adapters/` 下的Next.js目标模板来源，生成到输出project，保留来源/许可 | 仅适用于明确选择兼容架构；不能成为所有项目唯一骨架 |
| 旧clone Skill Phase3、Phase4 StageB及页面装配步骤 | 迁移前端组件实现、资产配置、类型/API客户端、页面装配工作；明确Agent实现任务入口 | 这些主要是流程而非现成通用前端生成脚本，不得虚称全部自动化 |
| `scripts/generate-backend-from-spec.mjs` | 迁移到后端适配器，复用SQL绑定、结果组装、事务、响应与拒绝生成逻辑 | 当前主要生成Next.js Route Handlers/MySQL支持；不等价Java/.NET生成器 |
| `scripts/generate-api-client-headers.mjs`、`generate-api-proxy-config.mjs` | 按已批准运行架构迁移客户端配置；明确本地API与外部API模式 | 不生成可携带历史目标凭据的透明生产代理；不靠外部API替代承诺的独立后端 |
| `scripts/record-build-manifest.mjs`、`scan-linked-assets.mjs` | 记录实际生成文件、资产和Spec映射 | 不依赖旧源码目录 |
| `scripts/verify-generated-backend.mjs`、`verify-generated-backend-with-server.mjs`、`check-backend-route-verification.mjs` | 迁移实际路由响应、查询执行和读写授权验证 | 用授权测试环境；不重新分析/修改数据库契约 |
| `scripts/check-api-fetch-coverage.mjs`、`check-runtime-page-parity.mjs`、`runtime-data-binding.mjs` | 抽取目标工程运行观察和与Spec包基准证据的比较 | 原目标浏览器采集归collector；本阶段不得在线重访原站补证 |
| `scripts/check-no-render-error.mjs`、`check-deliverable-behavior.mjs`、`check-no-hardcoded-db-rows.mjs`、`check-screenshot-not-faded.mjs` | 迁移适用工程/运行检查，并按目标技术栈适配 | 不通过冻结行、吞错误、透明代理伪造功能完成 |
| `scripts/seal-project-evidence.mjs`、`validate-spec-assets.mjs` | 仅保留代码包与自身验证的一致性检查 | 不写回输入Spec readiness，不带回旧跨阶段事务 |

## 按顺序执行的任务

1. **G1 / P0：架构输入与Spec读取。** 使用 `templates/architecture.template.md`；建议入口 `node src/cli.mjs generate --spec <Spec包> --architecture <架构输入> --out <新代码包>`（待实现）。校验必要选择、Spec版本及操作可实现性；不支持架构明确拒绝，不能回退Next.js。
2. **G2 / P0：适配器边界和目标骨架。** 将读取Spec、产出文件、验证结果与具体框架解耦。先迁移已有Next.js适配器作为回归基线；它不等于项目组已经选定最终架构。仅有架构输入明确匹配时生成该骨架。
3. **G3 / P0：前端。** 按组件/页面/行为Spec实现真实布局与状态，资产来自包或明确允许的稳定地址；数据绑定按API契约。遇到歧义输出具体退回项，不打开原站猜答案。保留组件→Spec映射。
4. **G4 / P0：后端。** 从API/数据库契约生成路由、绑定、结果组装及错误行为；尊重既有数据库结构，不擅自迁表。认证集成缺契约时明确阻断受影响路径，不能生成默认管理员或跳过校验。
5. **G5 / P0：集成与验证。** 依项目组要求安装/锁定依赖、构建、启动，验证前后端联通、实际查询、分页、空/错误态及视觉/行为。使用授权测试库/夹具，生产写入不属于默认验收；HTTP200或build通过不足以声明应用完成。
6. **G6 / P1：交付与可替换性。** 输出工程、配置示例、启动命令、实际测试结果、操作实现/拒绝清单和偏差。不依赖旧源码/兄弟仓库即可运行。第二种技术栈只在项目组明确要求时开发，不先搭复杂插件平台。

## 输出布局（待实现）

```text
output/<package-id>/
  manifest.json
  HANDOFF.md
  architecture.json                 # 规范化后的架构输入，不含秘密
  project/                          # 前后端可同仓或分目录，服从架构要求
  implementation-map.json          # 实际文件/接口与输入Spec对应
  validation/                      # 构建、路由、页面、行为等实际结果
  DELIVERY.md                      # 依赖、配置、启动、缺口与风险
```

运行时数据/凭据不进入Git。目标工程生成目录仍是独立交付物，不覆盖生成器自身源码。交付说明须明确可运行命令和版本；不能带着旧Run机器绝对路径、认证缓存或.next缓存交付。

## 迁移测试与验收

- 从旧 `tests/spec-assets.test.mjs` 中提取生成器、参数绑定、结果组装和拒绝生成用例；审查 `tests/authenticated-session-resolver.test.mjs` 适用部分。旧 `check-assembler-regression.mjs` 仅作为回归方法来源，不能遍历生产历史Run成为新项目启动依赖。
- 固定脱敏Spec夹具验证生成文件及运行行为，不以字符串存在代替路由执行。缺映射/未知transform必须拒绝相关操作，不生成假数据兜底。
- 架构缺失或不支持时不输出冒充完成的工程；不会悄悄回退技术栈。
- 将Spec包移动到新路径、禁止访问原站且没有旧仓库时，仍可生成；运行测试只允许批准的依赖、模型服务及测试后端环境。
- 用已批准的架构完成至少一条前端输入→本地后端→测试数据库→前端呈现的实测链；写操作仅在授权测试库执行并清理本次数据。
- 生成完成后不修改输入Spec；返回缺口写在本代码包交接文档中。未达到目标架构或有必需操作拒绝时，不能称完整交付。

## 迁移基线与状态

- 旧项目只读来源：`/Users/waitforpro/source/ai-website-cloner-baseline`。
- 本次文档核查的旧仓库 HEAD：`e36e4021058e5ec155d38d3652a90ce066b1a9df`（2026-09-20）。开始迁移时核对 HEAD 和工作区差异；若有变化，记录实际来源，不宣称仍使用此基线。
- ~~本项目当前只有目录与模板，尚无可执行功能。~~ 2026-09-20 已完成第一轮迁移：
  本项目现在有可运行入口与测试。**但不是所有任务都完成** —— 逐项状态以
  [docs/migration-progress.md](docs/migration-progress.md) 为准，不要把本 README 的任务清单当作已完成清单。
- 迁移以保留经过验证的行为为目标，允许抽取和适配，不允许整包复制旧编排。旧历史 Run 仅可作只读、脱敏后的回归输入，不能当新采集或完整成功样本。
- 工具实现建议先沿用旧代码的 Node.js ESM（旧项目 engines 为 Node >=24），便于迁移 `.mjs`；这不是目标应用的技术栈限制。仅安装实际依赖，直接 import 的包须直接声明，不依赖旧仓库 node_modules 或全局环境。

## 三项目交接约定

`collector → evidence-package → spec-analyzer → spec-package → code-generator → code-package`。
每个包包含 `manifest.json`、`HANDOFF.md` 及真实文件。参见 [交接约定](docs/handoff-contract.md) 与本项目 `templates/`。
包内引用采用包根相对路径；运行输入可以是明确绝对路径，但换目录后不能靠旧目录才能解释包。下游不修改输入；补证/修订产生新版本。

当前manifest草案只定义包外壳，不是业务Spec schema。第一轮实现须把本README要求的实际文件登记进files并写明版本。缺输入可完成本地实现与夹具验证，不得冒充完成真实目标验收。
跨仓库格式调整需输出具体交接说明，由各仓库任务同步兼容副本；单仓库任务不擅自编辑兄弟仓库。不得新建第四个共享源码项目、依赖兄弟源码或使用软链接绕过隔离。

## 实际可用的安装 / 运行 / 测试命令

以下命令均在本机实际执行过（Node v24.18.0），不是计划。生成器自身**无第三方依赖**；
依赖只出现在它生成的工程里。

```bash
node src/cli.mjs adapters                         # 列出**已实现**的适配器（当前只有一个）
node src/cli.mjs inspect --spec <Spec包>          # 只读核对身份与 readiness
node src/cli.mjs generate --spec <Spec包> --architecture <architecture.json> --out <空目录>

# 加上真实验证：安装依赖 → typecheck → 生产构建 → 起服务 → 按验收用例打真请求
node src/cli.mjs generate --spec <Spec包> --architecture <architecture.json> --out <空目录> \
  --verify --verify-port 3999 \
  --db-host 127.0.0.1 --db-port 3306 --db-user <u> --db-password <p> --db-name <n> \
  --liveness-mutate "<在授权测试库上做一次可逆改动的命令>" \
  --liveness-undo   "<撤销该改动的命令>"

npm test                                          # node --test tests/*.test.mjs
```

`--liveness-mutate/--liveness-undo` 是「改数据 → 响应跟着变 → 撤销后恢复」的活性检查。
**没有这一步，build 通过和 HTTP 200 都不足以说明后端真的在查库。**
生成器自身不带数据库驱动，也不猜该改哪一行 —— 命令由调用方显式提供。

## 开始方式与迁移报告

先阅读本项目 AGENTS、本 README 和角色与模型策略。编码任务再按需阅读迁移来源及其 import 依赖；执行与审计任务按对应角色边界开展。保留当前已有实现与用户修改，不能将源码目录当作空白骨架覆盖。
实际可用的命令见上一节「实际可用的安装 / 运行 / 测试命令」，均已在本机执行过。
本轮的迁移范围、逐项任务状态、实际测试原始输出与未完成项见 [docs/migration-progress.md](docs/migration-progress.md)。
每批迁移在本项目 `docs/migration-progress.md` 记录来源提交、迁移/拆分文件、保留语义、实际测试命令与原始结果、完成任务编号和未完成项。该文件是实施交接，不是新的治理平台。
用户自行提交Gitee：不自动commit、push、建远程或部署。README/AGENTS的修改不代表功能迁移完成。
> 维护备注：GitHub 贡献归属以提交作者身份为准。
