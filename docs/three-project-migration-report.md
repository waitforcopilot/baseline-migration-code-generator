# 三项目迁移汇总交接报告（第一轮）

- 日期：2026-09-20
- 实施者：Opus 5（本会话）
- 任务书：`/Users/waitforpro/source/ai-website-cloner-baseline/docs/audits/2026-09-20-three-project-migration-handoff-audit.md`
- 本文用途：把本轮实际做了什么、实际验证到什么程度、还差什么，交给**新会话的独立审计员**。
- **本文不是验收结论，也不预填审计判定。** 实施者不签署自己的独立审计 PASS。

---

## 0. 一句话结论

三个仓库都从「只有文档和空目录」变成了**有可运行入口、有真实产物、有自动化测试**的状态，
并且跑通了一条**真实的**端到端链路：真实浏览器采集 → 离线 Spec 分析 → 生成 Next.js 后端 →
真实构建、真实起服务、真查一个真 MySQL、并通过「改数据 → 响应跟着变」的活性检查，
生成后端对同一请求的响应与遗留目标**字节级一致**。

**但是**：这条链路跑在一个**本地受控夹具**上（我自己搭的遗留目标站点 + 一次性 MySQL 实例），
不是真实客户目标；前端生成**完全没有实现**；架构输入是夹具的，不是项目组的。
详见 §7「明确未完成的部分」。

---

## 1. 三仓库待审候选身份

三个仓库本轮**均未提交**（AGENTS 明确要求不自动 commit/push，由用户自行提交 Gitee）。
因此候选身份 = 起始 HEAD + 工作区差异。

| 仓库 | 起始 HEAD | 结束 HEAD | 工作区状态 |
|---|---|---|---|
| collector | `eae52ccee4088e8d0c9697035160c77409851ec3` | 同左（未提交） | 22 个新增/修改文件 + `tests/fixtures/` 夹具 |
| spec-analyzer | `eaaccac96f6aa879807945c945ff522fad93af62` | 同左（未提交） | 20 个新增/修改文件 + `tests/fixtures/` 夹具 |
| code-generator | `62682d1b2643e8a18031212c09be3b2498e8f9f9` | 同左（未提交） | 16 个新增/修改文件 + `tests/fixtures/` 夹具 |

### 1.1 待审文件清单与哈希（sha256 前 16 位）

`tests/fixtures/**` 是二进制截图与大 JSON，逐个列哈希意义不大，用目录哈希代替（见 §1.2）。

#### collector（HEAD `eae52cc`）

| 文件 | sha256[0:16] |
|---|---|
| `.gitignore` | `2be6b5f2b572b64c` |
| `README.md` | `cd7f87699eeea2fe` |
| `docs/migration-progress.md` | `aef562204e1d9840` |
| `examples/fixture-task.json` | `8a73f17639214304` |
| `package-lock.json` | `fc92b8248a2d412b` |
| `package.json` | `dab3f9f9a20bdbb6` |
| `src/capture-run.mjs` | `9c1660d2ed403f7c` |
| `src/capture/capture-entry.mjs` | `d96d6aab4eae7f9e` |
| `src/capture/database.mjs` | `15e8b799f6119cb9` |
| `src/capture/journey.mjs` | `8e010cd709fd8b6e` |
| `src/capture/ooxml-bytes.mjs` | `7b07486cdd005d38` |
| `src/capture/page-snapshot.mjs` | `8c28661c0a1edd27` |
| `src/capture/session.mjs` | `d46967a060ab0fa1` |
| `src/capture/visual-observation.mjs` | `3d2421da159f1440` |
| `src/cli.mjs` | `608f0c39146e6129` |
| `src/lib/package-shell.mjs` | `432d3808d1d45a45` |
| `src/lib/redact.mjs` | `792691890eec0fe9` |
| `src/package/facts.mjs` | `180939f0c95fe4a1` |
| `src/package/handoff.mjs` | `6301d978f3341282` |
| `src/task.mjs` | `ebcc94c3fbbb5893` |
| `tests/capture.browser.test.mjs` | `bf04409eb7cf2d84` |
| `tests/unit.test.mjs` | `e24a691459f1fbf0` |

#### spec-analyzer（HEAD `eaaccac`）

| 文件 | sha256[0:16] |
|---|---|
| `.gitignore` | `2be6b5f2b572b64c` |
| `README.md` | `50c34e834d3f127c` |
| `docs/migration-progress.md` | `a5d251bd5aee82df` |
| `package.json` | `b53ca46e1c3dac9b` |
| `src/analysis/api-operations.mjs` | `a42074af0bf3921c` |
| `src/analysis/ddl.mjs` | `2f0b5800308f65f4` |
| `src/analysis/framework-profile.mjs` | `9db91e08ba2dd8ad` |
| `src/analysis/operation-id.mjs` | `96dfae458dec4b38` |
| `src/analysis/sql-correlation.mjs` | `3be862daa32094cd` |
| `src/analysis/sql-parameterization.mjs` | `d3b28ac0bc48c928` |
| `src/analyze-run.mjs` | `c269de98c8bdf09b` |
| `src/cli.mjs` | `071258866ca9fc8b` |
| `src/input/evidence-package.mjs` | `c184678c72f733bd` |
| `src/lib/package-shell.mjs` | `432d3808d1d45a45` |
| `src/lib/redact.mjs` | `792691890eec0fe9` |
| `src/lib/spec-utils.mjs` | `c7c3dabaad4e3741` |
| `src/spec/database-contracts.mjs` | `705a93caaecd3277` |
| `src/spec/handoff.mjs` | `c799a0c489619769` |
| `src/spec/page-spec.mjs` | `b423143eef9772dd` |
| `tests/unit.test.mjs` | `047870aeec3508ee` |

#### code-generator（HEAD `62682d1`）

| 文件 | sha256[0:16] |
|---|---|
| `.gitignore` | `2be6b5f2b572b64c` |
| `README.md` | `bbdae0719061d987` |
| `docs/migration-progress.md` | `a4ab969c24011bd0` |
| `docs/three-project-migration-report.md` | （本文副本，哈希随本文自身变化，见 `/Users/waitforpro/source/baseline/docs/three-project-migration-report.md`） |
| `examples/fixture-architecture.json` | `8655567a3dd0e579` |
| `package.json` | `799650eaf0b2f310` |
| `src/adapters/nextjs-mysql/emit-route.mjs` | `6ad665a3fd62962d` |
| `src/adapters/nextjs-mysql/scaffold.mjs` | `6fff0d3d19eef239` |
| `src/architecture.mjs` | `d5ffd250d628e928` |
| `src/cli.mjs` | `26082a5508cf2424` |
| `src/delivery.mjs` | `7638710abe4187ee` |
| `src/generate-run.mjs` | `fc7bbbe933d80cc8` |
| `src/input/spec-package.mjs` | `3f96ac1608f49372` |
| `src/lib/package-shell.mjs` | `432d3808d1d45a45` |
| `src/lib/redact.mjs` | `792691890eec0fe9` |
| `src/validation/verify.mjs` | `b8843c18c2b5e339` |
| `tests/unit.test.mjs` | `f77c55246c2a859d` |

> `src/lib/package-shell.mjs` 与 `src/lib/redact.mjs` 在三个仓库里**哈希完全相同**
> （`432d3808d1d45a45` / `792691890eec0fe9`）—— 这是有意的：它们是三仓库各自持有的
> **兼容副本**，不是共享源码依赖，也不是软链接。审计员可以用这两个哈希验证副本同步。

### 1.2 夹具目录

| 路径 | 内容 |
|---|---|
| `collector/tests/fixtures/` | 遗留目标夹具站点、schema-only DDL、general_log 读取命令示例 |
| `spec-analyzer/tests/fixtures/evidence-package/` | 一个完整采集包副本（路径已搬移，不指向 collector 的 output） |
| `spec-analyzer/tests/fixtures/schema.sql` | DDL 解析用例 |
| `code-generator/tests/fixtures/spec-package/` | 一个完整 Spec 包副本（路径已搬移） |

---

## 2. 端到端三个交付包

三个包的绝对路径、ID、版本与相互输入引用如下。**这些目录被 `.gitignore` 忽略，
不随 Git 备份 —— 不能当作已备份的证据。** 审计员如需复验请按 §5 重跑。

| 阶段 | 绝对路径 | package_id | version | status | inputs 引用 |
|---|---|---|---|---|---|
| 1 采集 | `/Users/waitforpro/source/baseline/collector/output/chain` | `evd-fixture-cms-20260920T011740Z` | 1 | `complete` | 无（链路起点），任务 `fixture-cms-article-list` |
| 2 分析 | `/Users/waitforpro/source/baseline/spec-analyzer/output/chain` | `spec-fixture-cms-20260920T011744Z` | 1 | `complete` | `evd-fixture-cms-20260920T011740Z` v1 |
| 3 生成 | `/Users/waitforpro/source/baseline/code-generator/output/chain` | `code-db-asset-20260920T011749Z` | 1 | `complete` | `spec-fixture-cms-20260920T011744Z` v1 + 架构输入 |

**这三个包是真串联的**，不是手造的三个互不关联的包：

- 第 2 个包的 `manifest.json → inputs[0].package_id` 精确等于第 1 个包的 `package_id`，
  并记录了读取位置；分析前逐文件校验了第 1 个包 `files[]` 的字节数与 sha256。
- 第 3 个包同理引用第 2 个包。
- 第 2、3 个包的 `gaps[]` 里带 `inherited:` 前缀的条目是上游缺口的原样透传。

### 2.1 链路上的关键事实流

```text
遗留目标（夹具）        http://127.0.0.1:8971/article  +  MySQL 127.0.0.1:33061/baseline_fixture
        │
        │  collector：真实 chromium 会话，同一会话里同时做 网络recorder / 页面观察 / 6 步行程
        ▼
evidence-package        4 条同源 fetch（带 requested_at/responded_at/trigger/provenance）
                        7 个区域 + 10 个控件 + 1 个内部滚动容器 + 33 个文件
                        994 字节 general_log 原文（8 条业务语句，未解析未分类）
        │
        │  spec-analyzer：**完全离线**（无 HTTP、无数据库、无旧 Run），输入只读
        ▼
spec-package            推导出时钟偏移 -28799617ms（≈ -8h，DERIVED，8/8 条语句归因成功）
                        2 个 API 操作；其中 1 个 database_binding_complete=true
                        参数化 SQL + page_offset 绑定（page_base=1，由 page=1/2 两次观察证明）
                        7 条 response_mappings（含 snake_case_to_camel_case）
                        另 1 个操作只观察到一页 → page_base=NOT_PROVEN → 必须被拒绝生成
        │
        │  code-generator：只读 Spec，遵从 readiness
        ▼
code-package            生成 1 个 Route Handler，拒绝 1 个操作（拒绝原因写进 implementation-map）
                        npm install 0 / tsc --noEmit 0 / next build 0
                        起真服务 → 打真请求 → 200，响应与遗留目标 **JSON 全等**
                        活性检查：改库中一行 → 响应变化 → 撤销 → 恢复原值
```

---

## 3. 格式变更与三仓库兼容同步

### 3.1 交接包外壳（`contract_version: "1.0.0"`）

`docs/handoff-contract.md` 草案里的 `contract_version: "0.1"` 与
`templates/manifest.example.json` 的外壳，本轮落实为实际实现，并**统一提升为 `1.0.0`**。
三个仓库各持一份**字节相同**的 `src/lib/package-shell.mjs`（哈希 `432d3808d1d45a45`）。

相对草案的具体变化：

| 字段 | 草案 | 现在 | 理由 |
|---|---|---|---|
| `contract_version` | `"0.1"` | `"1.0.0"` | 从「外壳草案」变成有实现与校验的契约 |
| `producer` | `{project, git_commit}` | `+ version`、`+ git_worktree_dirty` | 未提交时 `git_commit: null`（不伪造），工作区脏也要如实记录 |
| `files[]` | `{path, purpose}` | `+ bytes`、`+ sha256` | 下游要能校验引用完整性；登记不存在的文件会直接抛错 |
| `gaps[]` | `{缺项,原因,影响,退回阶段}` | `{id, what, why, impact, owner_stage, blocking}` | `blocking: true` 时 `seal(complete)` 会抛错 —— 影响必需交付范围的缺口不能标 complete |
| `inputs[]` | 「上游包身份、版本及读取位置」 | 同左，具体化为 `identity` 对象 | 三仓库读法一致 |

**被拒绝的版本实例（实测）**：把一个包的 `contract_version` 改成 `"0.1"` 后，
`spec-analyzer inspect` 以退出码 1 拒绝，错误信息
`unsupported contract_version "0.1"; this project supports 1.0.0`。

### 3.2 业务 Spec 契约（第 2 → 第 3 阶段）

生产者（spec-analyzer）与消费者（code-generator）使用同一版本：

| 文件 | `$schema` |
|---|---|
| `spec/spec-manifest.json` | `baseline/spec/spec-manifest/v1` |
| `spec/api-operations.json` | `baseline/spec/api-operations/v1` |
| `spec/database-schema.json` | `baseline/spec/database-schema/v1` |
| `spec/database-operations.json` | `baseline/spec/database-operations/v1` |
| `spec/acceptance-cases.json` | `baseline/spec/acceptance-cases/v1` |
| （code 包）`implementation-map.json` | `baseline/code-package/implementation-map/v1` |
| （采集任务输入）`task.json` | `baseline/collector/task/v1` |
| （架构输入）`architecture.json` | `baseline/code-generator/architecture/v1` |

相对旧 `templates/*.json` 的**有意改动**（三处，都是为了不伪造证据）：

1. `api-operations` 的 `pagination_base`：旧模板写死 `1`；现在是
   `pagination_base: null` + `pagination_base_evidence_level: "NOT_PROVEN"`，
   真正的基数由 `database-operations` 的多页观察证明。
2. `spec-manifest`：旧模板有 `generator_ready` / `spec_generator_ready` /
   `clone_fidelity_ok` / `backend_api_service_ready` 四个混合 readiness 布尔。
   现在只有一个 `readiness` 对象，内含
   `operations_generatable` 与 `operations_must_be_refused` 两个**按操作**的清单。
   外层 `manifest.json` 只表达交接状态，**不维护第二套就绪结论**。
3. `database-operations` 的 `response_envelope` 增加 `constants` 与 `constants_evidence`：
   `code`/`msg` 这类不来自数据库列的信封字段，值取自实际样本原文并标 `OBSERVED` +
   `sample_count`，生成器逐字写出；只有一个样本时不声称该值恒定。

**跨仓库同步已完成**：三仓库的 `docs/handoff-contract.md` 仍是原草案文本（未改动）；
实际契约以三份实现副本为准，`contract_version` 一致。
**建议审计员核对这一点**：草案文档与实现之间存在措辞差（`0.1` vs `1.0.0`），
本轮没有改动 `handoff-contract.md`（它是用户已提交的文件，且改它属于文档同步而非迁移实现）。
这是一个应当由用户决定要不要同步的**已知不一致**，列为 §7 的 U-8。

### 3.3 被拒绝的缺字段实例（实测）

| 场景 | 实际结果 |
|---|---|
| Spec 里某操作 `completeness.binding_complete=false` | 生成器拒绝该操作，工程里没有该路由；理由写进 `implementation-map.json.refused` 与 `DELIVERY.md` |
| SQL 里有 `:slot` 但 `parameter_bindings` 里没有对应绑定 | 拒绝该操作，理由 `SQL 里的占位符 :xxx 在 Spec 的 parameter_bindings 中没有对应绑定` |
| 未实现的 transform | 拒绝该操作，理由写明 transform 名 |
| 架构输入是 java/spring-boot 或 postgres/pg | CLI 退出码 1，`no implemented adapter ... 拒绝生成 —— 不会回退到其他技术栈` |
| DDL 里含 `INSERT` | 采集阶段直接拒绝登记：`Register a schema-only export` |
| DDL 跨多个数据库 | 拒绝：`DDL spans multiple databases` |

---

## 4. 各项目脱离旧源码/兄弟源码仍可运行 —— 实际方法与结果

**不是**靠「没看到跨目录 import」这种声明，而是：

1. **三处独立的 grep 测试**（每个仓库一条），对本仓库 `src/` 扫描指向
   `ai-website-cloner-baseline` 或另外两个兄弟仓库的 `import`/`export`。全部为空。
   （注释里写「迁移来源：<旧仓库路径>」是允许的，被测试排除。）
2. **依赖隔离**：
   - collector 有自己的 `package.json` + `package-lock.json`，直接依赖只有 `playwright`
     （`mysql2` 只是 devDependency，供夹具的 general_log 读取命令用，产品代码不 import）。
   - spec-analyzer 与 code-generator **零第三方依赖**，没有 `node_modules`，也没有锁文件。
     它们能跑本身就证明没有从任何 `node_modules` 借东西。
3. **夹具自带**：spec-analyzer 的测试夹具是一个**复制到本仓库内**的采集包
   （`tests/fixtures/evidence-package/`），不指向 collector 的 `output/`；
   code-generator 同理。两个仓库的测试在另外两个仓库被删除的情况下依然能跑。
4. **包可搬移测试**：code-generator 有一条用例把 Spec 包复制到
   `<tmp>/deep/nested/spec` 再生成，验证包内引用是包根相对的。
   collector 有一条用例把采集包复制到新目录后逐文件核对引用仍有效。

**未做的隔离验证**：没有在一台**没有旧仓库**的干净机器上重跑。
本机 `/Users/waitforpro/source/ai-website-cloner-baseline` 依然存在。
审计员若要更强的结论，可以把三个仓库复制到临时目录、删除或重命名旧仓库后重跑测试。

---

## 5. 复现步骤

### 5.1 前置（本地受控夹具，不涉及任何真实客户环境）

```bash
# 一次性 MySQL 实例（数据目录在临时目录，端口 33061，general_log 写到表）
mysqld --initialize-insecure --datadir=<tmp>/mysql/data --basedir=/opt/homebrew/opt/mysql@8.4
mysqld --datadir=<tmp>/mysql/data --basedir=/opt/homebrew/opt/mysql@8.4 \
       --port=33061 --socket=/tmp/bl-fixture.sock --mysqlx=0 \
       --general-log=ON --log-output=TABLE --bind-address=127.0.0.1 &

mysql -h127.0.0.1 -P33061 -uroot --protocol=TCP -e "CREATE DATABASE baseline_fixture CHARACTER SET utf8mb4;"
mysql -h127.0.0.1 -P33061 -uroot --protocol=TCP baseline_fixture \
      < collector/tests/fixtures/cms_fixture.sql
# 再插入 23 行测试数据（id 1..23，status 0/1 交替）

# 遗留目标夹具站点
cd collector && node tests/fixtures/target-app.mjs --port 8971 --mysql-port 33061 &
```

### 5.2 三阶段

```bash
cd collector
npm install && npx playwright install chromium
node src/cli.mjs capture --task examples/fixture-task.json --out output/chain

cd ../spec-analyzer
node src/cli.mjs analyze --input ../collector/output/chain --out output/chain

cd ../code-generator
node src/cli.mjs generate --spec ../spec-analyzer/output/chain \
  --architecture examples/fixture-architecture.json --out output/chain \
  --verify --verify-port 3998 \
  --db-host 127.0.0.1 --db-port 33061 --db-user root --db-password '' --db-name baseline_fixture \
  --liveness-mutate "mysql -h127.0.0.1 -P33061 -uroot --protocol=TCP baseline_fixture -e \"UPDATE cms_article SET title='LIVENESS_PROBE' WHERE id=22\"" \
  --liveness-undo   "mysql -h127.0.0.1 -P33061 -uroot --protocol=TCP baseline_fixture -e \"UPDATE cms_article SET title='夹具文章 22' WHERE id=22\""
```

### 5.3 网络 / 数据库依赖与授权

| 阶段 | 需要网络？ | 需要数据库？ | 需要授权？ |
|---|---|---|---|
| collector | 需要（访问目标） | 只在 `database_capture:true` 时，通过任务提供的外部命令 | **是** —— 任务必须显式声明 `granted_by`/`granted_at`/`interaction` |
| spec-analyzer | **否** | **否** | 否（只读本地包） |
| code-generator 生成 | 否 | 否 | 否 |
| code-generator `--verify` | 只访问 127.0.0.1 的自身服务 | **是**（授权测试库） | **是** —— 活性检查会改一行再撤销 |

### 5.4 脱敏配置示例（不含任何真实密钥）

- 采集任务：`collector/examples/fixture-task.json`
  —— `auth_state_path` 只是本机路径引用，导出进包时被置为 `null`。
- 架构输入：`code-generator/examples/fixture-architecture.json`
  —— 只声明**环境变量名**（`DATABASE_HOST` 等），不含值。
- 生成工程：`project/.env.example` 是占位模板；`.env.local` 在验证后被删除，
  且从不登记进 `manifest.files`；生成工程自带 `.gitignore` 排除它。

---

## 6. 各仓库测试结果汇总

| 仓库 | 命令 | 用例数 | 通过 | 失败 | 退出码 |
|---|---|---:|---:|---:|---:|
| collector | `node --test tests/*.test.mjs` | 15 | 15 | 0 | 0 |
| spec-analyzer | `node --test tests/*.test.mjs` | 17 | 17 | 0 | 0 |
| code-generator | `node --test tests/*.test.mjs` | 13 | 13 | 0 | 0 |
| **合计** | | **45** | **45** | **0** | |

逐条用例名与耗时的原始输出见各仓库 `docs/migration-progress.md` §6。

### 6.1 一次被验证真正抓到的缺陷（说明验证不是走过场）

第一次带 `--verify` 生成时 `tsc --noEmit` 退出码 **2**：

```text
src/lib/db.ts(37,33): error TS2769: No overload matches this call.
  Argument of type 'unknown[]' is not assignable to parameter of type 'ExecuteValues | undefined'.
```

`dbModule()` 把绑定值声明成了 `unknown[]`，mysql2 的 `execute()` 不接受。
已修为显式的 `BindValue` 联合类型，复测退出码 0。

---

## 7. 明确未完成的部分（不要当作已完成）

### 7.1 最终架构是否已确认

**没有。** 本轮使用的是我自己写的夹具架构输入
（`code-generator/examples/fixture-architecture.json`，`decided_by` 字段里写明了
「本地夹具……不代表任何项目组的最终架构选型」）。
`code-generator` 目前只实现了**一个**适配器 `nextjs-route-handlers+mysql`，
其他技术栈会被**显式拒绝**（这是设计要求，不是缺陷，但也意味着还没有能力）。

### 7.2 真实目标验收是否完成

**没有。** 所有采集都在本地受控夹具上完成：

- 「遗留目标」是我写的 `collector/tests/fixtures/target-app.mjs`。
- 「客户数据库」是我起的一次性 MySQL 实例（临时目录、非标准端口、用完即弃）。
- 「客户 DDL」是我写的 schema-only 文件。

**「本地样本链跑通」≠「实际目标迁移验收」。** 后者需要人类操作者提供真实目标授权、
真实认证状态、真实 DDL 与真实 general_log 读取权限。

### 7.3 未完成 / 未验证清单

| 编号 | 项目 | 未完成的是什么 | 负责阶段 |
|---|---|---|---|
| U-1 | collector | Ant Design / VXE Table / TinyMCE 控件适配器未迁移，`generic` 是唯一适配器 | collector |
| U-2 | collector | 认证状态采集（旧 `capture-auth-state.mjs`）未迁移 | collector / 人类操作者 |
| U-3 | collector | 页面资产（图片/字体）下载未实现，`evidence/page/assets/` 不产出 | collector |
| U-4 | spec-analyzer | 组件 Spec 的语义命名 / 交互意图 / 复用判断未自动化（每份 Spec 里有 `AGENT_TODO`，`spec-manifest` 里逐文件标 `agent_todo_open: true`） | spec-analyzer |
| U-5 | spec-analyzer | 原文一致性核对、二进制/xlsx 响应契约、JSON Schema 文件（`schemas/` 仍为空）未迁移 | spec-analyzer |
| U-6 | 全链 | **写操作（INSERT/UPDATE/DELETE）全链未实测** —— 夹具只覆盖读操作 | collector → analyzer → generator |
| U-7 | code-generator | **前端生成完全未实现**；认证集成未实现；只有一个适配器 | code-generator |
| U-8 | 三仓库 | `docs/handoff-contract.md` 仍写 `contract_version: 0.1`，实现是 `1.0.0`。本轮没有改这份用户已提交的文档 | 待用户决定 |
| U-9 | 全链 | 未在**没有旧仓库**的干净机器上重跑（见 §4 末段） | 审计员可自行加强 |

### 7.4 本轮对用户已提交文件的改动（需要用户知情）

| 文件 | 改动 | 理由 |
|---|---|---|
| 三仓库 `.gitignore` | `input/` → `/input/`，`output/`/`work/`/`secrets/`/`dist/`/`build/`/`coverage/` 同样锚定到仓库根 | 原规则会把 `src/input/` 这个**源码目录**一起忽略掉 —— `spec-analyzer/src/input/evidence-package.mjs` 与 `code-generator/src/input/spec-package.mjs` 本来无法提交。这是必须修的实际阻塞问题 |
| 三仓库 `README.md` | 新增「实际可用的安装 / 运行 / 测试命令」一节；把「当前只有目录与模板，尚无可执行功能」改为指向 `docs/migration-progress.md` 的逐项状态 | README 原文要求实现后更新真实命令；同时避免 README 的任务清单被误读成已完成清单 |

除此之外**没有**修改任何用户已提交的文件。旧仓库（`ai-website-cloner-baseline`）
全程只读：未修改、未提交、未新增任何文件。

---

## 8. 给独立审计员的入口清单

### 8.1 先核对候选身份

```bash
cd /Users/waitforpro/source/baseline/<repo> && git rev-parse HEAD && git status --porcelain --untracked-files=all
```
与本文 §1 的 HEAD 和文件哈希比对。**三仓库均未提交，所以必须核对工作区差异，不能只看 HEAD。**

### 8.2 各项目入口

| 仓库 | 入口 | 说明 |
|---|---|---|
| collector | `src/cli.mjs` (`capture` / `validate-task` / `preflight`) | 需要 `npm install` + `npx playwright install chromium` |
| spec-analyzer | `src/cli.mjs` (`analyze` / `inspect`) | 零依赖，直接跑 |
| code-generator | `src/cli.mjs` (`generate` / `inspect` / `adapters`) | 零依赖；`--verify` 才需要数据库 |

### 8.3 建议的独立复验路径

1. 三个仓库各跑 `node --test tests/*.test.mjs`，核对用例数与退出码（§6）。
2. 用**自己选的**临时输出目录重跑 §5 的三阶段链路，不要覆盖 §2 里的现有包。
3. 抽查事实与 Spec 的绑定：
   - 打开 `spec-analyzer/output/chain/spec/database-operations.json`，
     把 `correlation_basis.clock_offset.reason` 声称的偏移，手工套到
     `evidence/database/sql-window.raw.txt` 的时间戳上，检查它是否真的落进
     `evidence/network/captures.json` 里对应请求的 `requested_at`/`responded_at` 区间。
   - 检查 `pagination.page_base=1` 的依据 `observations`：是不是真有 page=1 和 page=2 两次观察。
   - 检查被拒绝那个操作的 `missing_fields` 是否确实无法从采集包推出来。
4. 验证拒绝路径不是摆设：手工把 Spec 的某个 `binding_complete` 改成 `false`（在**自己的副本**上），
   重跑生成，确认对应路由文件不再产出。
5. 验证活性检查不是摆设：把生成的 route 改成返回硬编码数据，重跑 `--verify`，
   确认 `changed_after_mutation` 变成 `false`。
6. 验证隔离：把三个仓库复制到临时目录、把旧仓库重命名，再跑全部测试。

### 8.4 已知失败 / 已知不成立的断言

- **没有任何一条**真实客户目标的采集或验收。
- **没有**前端产物。
- **没有**写操作（INSERT/UPDATE/DELETE）的全链实测。
- **没有**在干净机器上验证隔离。
- 三仓库 `docs/handoff-contract.md` 的 `contract_version` 与实现不一致（U-8）。
- 组件 Spec 的语义部分是 `AGENT_TODO`，**未完成**。

### 8.5 审计产物建议路径

```text
/Users/waitforpro/source/baseline/code-generator/docs/audits/<实际日期>-three-project-migration-independent-audit.md
```

**本报告不预填审计结论。** 请独立审计员自行选择方法、自行执行测试、
自行抽查事实与 Spec 的绑定，并与本文的自陈比较；不要把本文的自陈当作验证结果。
