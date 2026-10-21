---
name: clone-website
description: 用一个指令串联 Baseline 的 collector、spec-analyzer、code-generator，完成网站核心业务功能迁移；支持只执行 collector 并验证证据包的 collector-only 模式，以及采集验证通过后才继续的 full-chain 全链模式。
---

# 核心业务功能迁移

用户示例：`$clone-website https://example.com`，或“使用 clone-website 迁移这个网站”；只采集时如“只执行 collector”“跑一次 collector 并验证采集结果”。

这是一个由当前 Agent 执行的 Skill，按所选模式调用独立应用，不是新服务或模型调度器。用户不必手动切换应用、编写 JSON 或执行脚本。已有充分输入和授权时连续推进；缺少决定性信息时只询问缺项，不要求用户重新说明已有内容。

## 运行模式与阶段停止门（先于一切其他步骤）

开始前先确定模式并在 `执行结果.md` 记录；模式一经确定，不得在运行中悄悄扩大。

| 模式 | 何时选用 | 允许的范围 |
|---|---|---|
| `collector-only` | 用户只要求采集/运行 collector/生成或验证证据包/“跑一次 collector”，或未要求分析与代码 | 只执行下文 §1。只产生 `inputs/task.json`、`evidence/`、`logs/`、`执行结果.md` |
| `full-chain` | 用户明确要求迁移、克隆、采集+分析+生成代码，或明确说全链 | §1 通过阶段门后才可进入 §2，§2 通过后才可进入 §3 |

- 请求语义不能确定属于哪种时，只问一句“仅采集并验证，还是继续分析并生成代码？”。不得把“跑一次 collector”“只采集”解释为全链，也不得因为只给了 URL 就默认只采集：仅有 URL 且措辞是迁移/克隆按 `full-chain`。
- `collector-only` 的硬性禁止：不创建 `architecture.json`（连草稿也不写），不询问或推断项目组架构，不运行 spec-analyzer 或 code-generator 的任何命令，不创建 `spec/`、`code/`，不读取兄弟应用来“预先准备”。只需要定位并核实 collector。
- 终态只有三种，写入 `执行结果.md` 并如实告知用户：
  - `collector_run_complete`：包装器退出 0 且证据包验证通过；
  - `collector_run_blocked`：任一步骤失败、包阻断、`verify-package` 未通过或身份前后不一致；
  - `collector_run_needs_input`：缺授权、范围、登录访问、客户功能清单，或 task 无效、Run 目录不是新的。
- `collector-only` 到终态即停止。`blocked`/`needs_input` 时说明缺口和负责阶段，等待用户或独立审计；不自动进入下一阶段，不修源码重跑，不用旧测试或旧包背书。终态 `complete` 也只表示“证据包通过当前校验器”，仍须交独立审计，正式执行者不自签独立 PASS。
- `full-chain` 只有在 §1 终态为 `collector_run_complete`（包装器退出 0、`next_stage_allowed=true`）后才可进入 §2；未满足时按 collector-only 的停止规则处理。

## 目标与边界

- 核心业务功能 100% 克隆的验收分母是客户确认的功能清单，不是发现的全部页面、API 或按钮。沿用各仓库 `docs/template/` 的清单和验收模板；Agent 可根据证据整理草稿，但不能替客户确认。
- 系统管理、登录、权限、角色、菜单、系统日志不计入核心业务功能范围。必要的认证、导航和运行依赖仍需明确处理；不因此绕过权限或使业务无法运行。
- 界面不追求 100% 高保真；保留足以支撑核心业务流程、规则、数据和验收的证据。截图相似不能替代业务验证。
- 保留三个应用独立运行和包交接的能力。只调用现有入口，不复制旧全链脚本、不增加三个子 Skill、不在执行失败后临时修源码。
- 按各仓库 AGENTS 和角色策略执行；用户已明确指定的例外有效。记录当前真实模型及角色，不伪称自动切换。实施、自检、正式执行和独立审计分别表述，产物作者不能自行签署独立审计通过。

## 定位应用与准备输入

1. 优先使用用户指定的仓库位置；否则从当前工作目录及父目录识别 Baseline 根目录。本机可检查 `/Users/waitforpro/source/baseline`，不可假定其他机器也存在该路径。`collector-only` 只需核实 collector 的 `src/cli.mjs`、`scripts/run-collector.mjs`、`scripts/verify-package.mjs`；`full-chain` 还需核实另两个应用的 `src/cli.mjs`。缺失则报告具体应用缺口。
2. 阅读将要使用的应用的 `AGENTS.md`、`README.md` 和 `docs/role-model-policy.md`（`collector-only` 只读 collector 的）。保留既有修改。按 README 准备依赖，不依赖旧仓库或兄弟仓库的 node_modules。
3. 从本次对话、客户清单和已提供文件提取目标 URL、业务范围、访问方式、采集授权（`full-chain` 另需项目组架构）。沿用已确认信息；URL 本身不等于写操作授权。缺少登录访问、客户范围确认时向对应负责人询问，不编造凭据、业务规则；`collector-only` 不询问架构。可先在授权范围采集并整理待确认清单，未经确认不宣称最终验收。
4. **Run 根目录**：用户指定的目录；未指定时使用 Baseline 下新的 `output/<任务标识>/`。以下均相对 Run 根目录，除 `inputs/` 外都必须是新建的：

   ```text
   <run>/inputs/task.json        # 由 Agent 生成；full-chain 另有 inputs/architecture.json（仅在进入 §3 时）
   <run>/logs/                   # 每步 stdout、stderr、退出码、冻结记录；Agent 不得往 evidence/spec/code 内写日志
   <run>/evidence/               # capture 输出；capture 前不存在或为空
   <run>/spec/  <run>/code/      # 仅 full-chain，同样新建且为空
   <run>/执行结果.md              # 位于 Run 根目录
   ```

   `执行结果.md`、日志、冻结记录、task、截图说明等一律不得写入任何包目录（`evidence/`、`spec/`、`code/`）：capture 前写入会使输出目录非空而被拒绝，capture 后写入会成为 manifest 未登记文件而使 `verify-package` 判失败。已有包与历史 Run 只读，重跑用新 Run 目录。
5. 由 Agent 依据 collector 当前任务 schema 和 README 生成 `inputs/task.json`（不得放进 `evidence/`）。示例夹具只用于理解格式，不能作为真实授权、选择器、业务证据或架构决定。交互步骤必须来自授权观察或已提供依据；不得猜测选择器后当作成功采集。`full-chain` 到 §3 时才依据 code-generator 的架构校验源码、支持列表及已确认架构生成 `inputs/architecture.json`。
6. 输入与输出使用绝对路径；命令在对应应用根目录运行。占位路径由 Agent 替换，用户无需执行这些内部命令。当前 CLI 的帮助和源码是参数依据。

## 顺序执行

### 1. collector：采集事实并验证证据包

capture 之前，Agent 自己先完成并确认：`collector-only` 范围或 `full-chain` 范围、正式执行角色/授权、目标 URL、客户业务清单、认证方式、读写权限和 DB_ASSET 输入；并用下面的命令预览脱敏后的 task，核对业务清单、授权和所有 required journey。包装器一旦启动就会真实采集，授权与范围必须在此之前确定。

```sh
node src/cli.mjs validate-task --task <task.json绝对路径>
```

正式 Run 只通过 collector 的包装器执行，不得改为手工只跑 capture 绕过校验：

```sh
node scripts/run-collector.mjs --task <run绝对路径>/inputs/task.json --run-dir <run绝对路径>
```

包装器按固定顺序执行，并把每步的命令、stdout、stderr、退出码保存到 `<run>/logs/`：

1. 冻结并保存 `logs/freeze-before.json`：collector 的 Git HEAD、完整 `git status --short --untracked-files=all`（含每个脏文件 SHA-256）、`candidate_sha256`、task 原始字节 SHA-256、`verify-package.mjs` 的 SHA-256、适配器清单及支持范围；
2. `preflight`；3. `validate-task`；4. 确认 `evidence/` 不存在或为空后 `capture --out <run>/evidence`；
5. `verify-package <run>/evidence --task <task.json>`：退出非 0、`failures` 非空、`package_id`/candidate/task 哈希与执行前记录不一致，一律判失败（包已落盘时也运行，保留原始失败摘要）；
6. 再次冻结（`logs/freeze-after.json`）并逐项比对执行前记录：HEAD、完整 status、candidate、task、适配器、校验器。任何差异（含 capture 期间修改 `src/` 或 task）判 `collector_run_blocked`，该 Run 作废，修复后用新 Run 目录和新候选重来；
7. 核对 evidence 在验证后未再变化，然后才在 Run 根目录写 `执行结果.md` 与 `logs/result.json`。

退出码：0 = `collector_run_complete`；1 = `collector_run_blocked`；2 = `collector_run_needs_input`。capture 的 1（输入/执行错误）、2（有阻断缺口）都算失败。只有 0 才是阶段门通过。

包装器退出后，Agent 仍须人工复核：manifest/HANDOFF、blocking 与 non-blocking 缺口、每项客户功能的证据、写入清理结果、敏感信息和未验证项；读写交互只在已授权范围进行，未能证明清理完成时报告残留。确认事实包与目标、范围一致，不能把 fixture、空截图或缺失请求当真实采集。采集阻塞或证据不足时停在具体缺口，不重复运行以“碰”出成功。

`collector-only` 到此结束：在 `执行结果.md` 补充人工复核结论后向用户报告，不生成 architecture/spec/code。

### 2. spec-analyzer：分析业务（仅 full-chain，且 §1 已 `collector_run_complete`）

进入前再次核对：`logs/result.json` 中 `status=collector_run_complete`、`next_stage_allowed=true`，且 `evidence/` 的 manifest 未变化。记录 spec-analyzer 的 Git HEAD 与完整 status，阶段结束后再核对；变化则停止。

```sh
node src/cli.mjs inspect --input <evidence绝对路径>
node src/cli.mjs analyze --input <evidence绝对路径> --out <spec绝对路径>
```

按当前实现需要及已有输入选择支持的分析 profile，不能静默用默认 profile 代替项目决定。检查 inspect 的问题列表，包括 file_problems；退出码为零或 ok=true 不足以证明输入有效。核对 Spec、manifest、HANDOFF、未解析项和客户功能清单的对应关系。

需要补证时，返回 collector 在原授权范围以新 Run 目录产生新版本事实包（同样经 §1 的包装器及阶段门），再重新分析；不要由分析器访问原站，不回写原包。相同缺口未获新证据时停止重复重跑。

### 3. code-generator：生产并验证代码（仅 full-chain，且 §2 通过）

此时才准备 `inputs/architecture.json`。记录 code-generator 的 Git HEAD 与完整 status，阶段结束后再核对。

```sh
node src/cli.mjs adapters
node src/cli.mjs inspect --spec <spec绝对路径>
node src/cli.mjs generate --spec <spec绝对路径> --architecture <architecture.json绝对路径> --out <code绝对路径>
```

先确认实际适配器支持已批准架构，检查 inspect 问题列表。缺少契约、功能不受支持或生成器拒绝的条目要保留并报告，不能删去清单条目来提高完成率。

按 README 在授权测试环境执行适用的构建、运行和业务验证；当前 CLI 的 `--verify` 及数据库、端口参数仅在对应环境与授权齐备时使用。真实写入验证必须有明确授权及可核实的清理机制；不要把原系统凭据带入生成工程。不访问原站补采、不修改输入 Spec。

## 交付与停止条件

- 每步保存实际命令、退出码及产物位置：§1 由包装器写入 `logs/` 和 `执行结果.md`；`full-chain` 后续阶段的日志同样写 `<run>/logs/`（文件名带 `spec-`、`code-` 前缀），并在 Run 根目录的 `执行结果.md` 追加对应章节。不得包含密钥或认证状态，不得把任何日志或报告放进已 seal 的包目录。遇到非零退出、blocked、交接问题或影响后续正确性的缺口时停止依赖步骤，说明缺项和负责阶段，不伪造包。
- 不能只读 summary/verdict 或包内自报字段就宣布通过；采集结果以 `verify-package` 通过为前提，再检查实际验证记录。build/runtime 的 not_run、未覆盖业务项、清理失败均如实列出。工具自测通过不等于真实站点迁移通过。
- 对客户确认清单逐项列出实现、验证证据及结论。完成率只计算已验证通过的清单项；清单未确认则分母未确定，不输出“核心业务 100% 完成”。
- 最终用简短中文说明模式、完成阶段、包的位置、核心业务已通过/未通过/未验证项及阻塞原因。无需用户理解内部脚本。未执行独立审计就标明，不把本次自检称为独立审计。
- 不自动提交、推送或部署；另有用户明确授权时按授权执行。
