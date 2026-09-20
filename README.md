# code-generator：第三阶段目标代码生产迁移与开发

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
- 本项目当前只有目录与模板，尚无可执行功能。下述任务是待实施迁移方案，不是已完成能力。
- 迁移以保留经过验证的行为为目标，允许抽取和适配，不允许整包复制旧编排。旧历史 Run 仅可作只读、脱敏后的回归输入，不能当新采集或完整成功样本。
- 工具实现建议先沿用旧代码的 Node.js ESM（旧项目 engines 为 Node >=24），便于迁移 `.mjs`；这不是目标应用的技术栈限制。仅安装实际依赖，直接 import 的包须直接声明，不依赖旧仓库 node_modules 或全局环境。

## 三项目交接约定

`collector → evidence-package → spec-analyzer → spec-package → code-generator → code-package`。
每个包包含 `manifest.json`、`HANDOFF.md` 及真实文件。参见 [交接约定](docs/handoff-contract.md) 与本项目 `templates/`。
包内引用采用包根相对路径；运行输入可以是明确绝对路径，但换目录后不能靠旧目录才能解释包。下游不修改输入；补证/修订产生新版本。

当前manifest草案只定义包外壳，不是业务Spec schema。第一轮实现须把本README要求的实际文件登记进files并写明版本。缺输入可完成本地实现与夹具验证，不得冒充完成真实目标验收。
跨仓库格式调整需输出具体交接说明，由各仓库任务同步兼容副本；单仓库任务不擅自编辑兄弟仓库。不得新建第四个共享源码项目、依赖兄弟源码或使用软链接绕过隔离。

## 开始方式与迁移报告

先阅读本项目AGENTS和本README，再阅读表内对应旧源码及其import依赖；只在本项目实施任务。已有 `src/` 子目录只是占位，可按上述职责增加模块，不必保持空目录名字作为设计约束。
当前没有可运行迁移命令。建立package/CLI后，在此文档更新真实安装、运行和测试命令；禁止把上述建议命令写成已经验证可用。
每批迁移在本项目 `docs/migration-progress.md` 记录来源提交、迁移/拆分文件、保留语义、实际测试命令与原始结果、完成任务编号和未完成项。该文件是实施交接，不是新的治理平台。
用户自行提交Gitee：不自动commit、push、建远程或部署。README/AGENTS的修改不代表功能迁移完成。
