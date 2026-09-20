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

---
---

# 本轮修复报告（2026-09-20，第二轮）

> **以上第一轮内容原样保留，不修改、不删除。** 第一轮的 FAIL 判定、未完成结论、
> 以及它自己披露的范围限制都仍然成立 —— 本章只记录**本轮实际做了什么、实际验证到什么程度**。
>
> 输入：`/Users/waitforpro/source/baseline/docs/audits/2026-09-20-three-project-migration-independent-audit.md`
> （第三方独立审计，总判定 FAIL，发现 F-1 ~ F-7）。
>
> **本章不签署独立审计通过。** Skill 已创建、文件已生成、单元测试通过，都不等于整体完成。
> 本轮仍有未完成、未验证与需要客户补充的事项，集中列在 §6。

## 1. 三仓库当前身份与本轮变更

本轮开始前，用户已在三个仓库各自提交了 2–3 个新提交（角色模型策略、核心业务验收模板、
统一 clone-website Skill）。本轮工作建立在这些提交之上，**未覆盖用户的任何改动**。

| 仓库 | 本轮起始 = 当前 HEAD | 与 origin/main | 未提交变更 |
|---|---|---|---|
| collector | `235192cc9c35b730fe1488e4df4cbd7fba64c809` | 同步 | 3 个已跟踪文件修改 + 24 个新增源码/文档 + 4 个夹具文件 |
| spec-analyzer | `f607e59dd56ae40936f533bc88982ab0636e2cc9` | 同步 | 3 个已跟踪文件修改 + 27 个新增源码/文档 + 43 个夹具文件 |
| code-generator | `9e01cc09d44e7f7ddac32522442700e83b0d006b` | 领先 1（用户的 Skill 提交未推送） | 3 个已跟踪文件修改 + 16 个新增源码/文档 + 58 个夹具文件 |

已跟踪文件的修改中，`AGENTS.md` 与 `README.md` 的改动**是用户自己的编辑**（统一 Skill 入口、
角色与模型策略、核心业务验收范围），本轮原样保留一并提交。
`.gitignore` 的改动是第一轮的修复（把 `input/`、`output/` 等锚定到仓库根，
否则 `src/input/` 这个**源码目录**会被整体忽略）。

### 本轮新增/修改的源码文件

**collector**（新增，除注明外）
```text
src/capture/adapters.mjs        新增  Ant Design / VXE Table / TinyMCE 控件适配器（C3）
src/capture/assets.mjs          新增  页面资产采集：内联 SVG + 同源外链资源（C5）
src/capture/journey.mjs         重写  清理进 finally、读回验证、页面稳定等待、适配器接管（F-4）
src/capture/page-snapshot.mjs   修改  containerStyleSubset 扩充布局属性（见 §3.7）
src/capture/capture-entry.mjs   修改  新增 requested_at / responded_at（离线归因所需）
src/capture-run.mjs             修改  归属/清理结论改为来自实际执行与读回；资产落包
src/task.mjs                    修改  写入归属的加载期强制校验（F-4）；适配器定位字段
src/cli.mjs                     修改  新增 adapters 子命令
tests/adapters.browser.test.mjs 新增  三个适配器的真实浏览器测试
tests/fixtures/widget-app.mjs   新增  复刻三个组件库 DOM 契约的夹具站点
tests/fixtures/target-app.mjs   修改  新增写接口（create/delete）+ utf8mb4
examples/fixture-write-task.json 新增 写操作全链任务
```

**spec-analyzer**（新增，除注明外）
```text
src/spec/evidence-closure.mjs      新增  证据引用闭合检查（F-5）
src/spec/machine-page-spec.mjs     新增  机器可读的 components.json / behaviors.json
src/spec/semantic-annotations.mjs  新增  语义标注输入 + 证据校验（S4）
src/analysis/data-binding.mjs      新增  文案↔API 字段绑定推导（前端生成的证据基础）
src/lib/json-schema-lite.mjs       新增  零依赖 JSON Schema 校验器
schemas/*.schema.json              新增  4 个稳定入口的 JSON Schema（S2/S5）
src/analysis/sql-correlation.mjs   重写  逐条稳定性判定；Execute 行计入（见 §3.8、§3.9）
src/analysis/api-operations.mjs    修改  二进制响应契约识别（S5）
src/spec/database-contracts.mjs    修改  insert_generated_key 带佐证判定；信封常量排除派生路径
src/analyze-run.mjs                修改  携带被引用证据、语义标注合并、schema 校验
examples/fixture-semantic-annotations.json 新增  Agent 撰写的语义标注（夹具目标）
```

**code-generator**（新增，除注明外）
```text
src/adapters/nextjs-mysql/emit-page.mjs   新增  前端页面生成（G3）
src/adapters/nextjs-mysql/emit-route.mjs  修改  请求形态守卫（F-1）；写语句与 insert_generated_key
src/adapters/nextjs-mysql/scaffold.mjs    修改  runWrite；BindValue 类型；布局属性
src/validation/verify.mjs                 重写  逐项 verdict、负向断言、真浏览器前端检查、异常必清理（F-2/F-3）
src/lib/package-shell.mjs                 修改  refreshRegisteredFiles（F-6）
src/generate-run.mjs                      修改  前端编排、封包前重新核验（F-6）
src/cli.mjs                               修改  失败传播、finally 清理、写用例闸门（F-2/F-3）
src/architecture.mjs                      修改  前端适配器声明与拒绝
```

## 2. 本轮实际执行的测试命令与结果

全部在本机执行（Node v24.18.0，macOS 26.4 arm64）。原始输出文件已落盘。

| 仓库 | 命令 | 退出码 | 结果 | 原始输出 |
|---|---|---:|---|---|
| collector | `node --test tests/*.test.mjs` | **0** | tests 22 / pass 22 / fail 0 / skipped 0 | `docs/evidence/2026-09-20-fix-round/tests-collector.txt` |
| spec-analyzer | `node --test tests/*.test.mjs` | **0** | tests 24 / pass 24 / fail 0 / skipped 0 | `docs/evidence/2026-09-20-fix-round/tests-spec-analyzer.txt` |
| code-generator | `node --test tests/*.test.mjs` | **0** | tests 21 / pass 21 / fail 0 / skipped 0 | `docs/evidence/2026-09-20-fix-round/tests-code-generator.txt` |
| **合计** | | | **67 / 67 通过，0 失败，0 跳过** | |

原始输出目录（绝对路径）：
`/Users/waitforpro/source/baseline/docs/evidence/2026-09-20-fix-round/`

链路 CLI 的原始 stdout 也在同一目录：

| 文件 | 内容 |
|---|---|
| `01-collector-capture-read.json` | 读链采集（status complete，41 文件，0 缺口） |
| `02-collector-capture-write.json` | 写链采集（status complete，33 文件，0 缺口） |
| `03-analyzer-analyze-read.json` | 读链分析（57 文件，2 个操作均可生成） |
| `04-analyzer-analyze-write.json` | 写链分析（50 文件，1 可生成 / 2 必须拒绝） |
| `05-generator-read-chain.json` | 读链生成+验证（verdict passed） |
| `06-generator-write-chain.json` | 写链生成+验证（status **blocked**，见 §4） |
| `07-write-residue-cleanup.txt` | 写验证残留清理后的行数核对（23 行，与初始一致） |

> 本表只记录**本轮实际跑出来的**结果。第一轮报告里的 45/45 不作为本轮证据。

## 3. 原审计 F-1 ~ F-7 逐项处理

### F-1 / P1：被拒绝的操作仍进入同一路由并执行 SQL —— 已修复

- **修复位置**：`code-generator/src/adapters/nextjs-mysql/emit-route.mjs`（请求形态守卫）、
  `src/generate-run.mjs`（把本路由上被拒绝的形态传给代码生成）。
- **做法**：每个已生成操作带上它**被观察到的精确查询参数集合**；请求的参数名集合必须与某个
  已观察形态**完全相等**才进入该分支。其他形态（含被拒绝操作的形态、从未观察过的形态）
  在**任何 `runQuery` 之前**返回 501，并带上确切拒绝理由。不做"包含即匹配"。
- **实际验证**：
  - 单元测试断言守卫代码位置在第一条 `runQuery` 之前（`code-generator/tests/unit.test.mjs`，
    用例「F-1：守卫在任何 SQL 之前拦住被拒绝的与从未观察过的请求形态」）。
  - **运行时负向断言**已并入 `--verify`：对被拒绝形态与一个从未观察过的形态发真请求。
    本轮写链实测结果（`06-generator-write-chain.json` 对应的 `validation/results.json`）：
    ```text
    passed  refused_shape:refused:get-api-article-page-shape-09c5cb06b1f1   → HTTP 501
    passed  refused_shape:refused:post-api-article-delete-shape-0a26e672a168 → HTTP 501
    passed  refused_shape:never-observed:post-api-article-create-...        → HTTP 501
    ```
    501 响应体带 `"reason":"...readiness.operations_must_be_refused 列出了该操作；缺 ..."`，
    且不含 `data` 字段。
- **剩余问题**：守卫按**查询参数名集合**区分形态。若两个操作参数名集合相同、仅**值域**不同，
  当前无法区分 —— 本轮未遇到该情形，也未实现值域级分派。

### F-2 / P1：验证器记录结果但不判失败 —— 已修复

- **修复位置**：`code-generator/src/validation/verify.mjs`（每项 `verdict` + `summarizeValidation`）、
  `src/cli.mjs`（失败转阻断缺口 + 非零退出）、`src/generate-run.mjs`。
- **做法**：安装/类型检查/构建/服务启动/逐条验收用例/负向断言/前端渲染/活性检查，
  每项产出 `passed | failed | not_run`；任一 failed → `G5-validation-failed` **阻断缺口** →
  包 `status: blocked` → CLI 退出码 2。验收用例现在真的**断言**：HTTP 状态须等于
  `expected.status`，响应**形状**须与 Spec 携带的样本一致。
- **实际验证**：
  - 故障注入单元测试：分别注入构建失败、请求失败、活性不变、负向断言失败、前端渲染失败，
    五种注入**全部**得到 `verdict: failed`；全未执行时得到 `not_run` 而不是 passed。
  - 封包级验证：注入构建失败后调用真实 `seal()`，得到 `status: "blocked"`（用例
    「F-2：验证失败必须让封包变成 blocked，不能标 complete」）。
  - **本轮真实触发过一次**：写链第一次带 `--verify` 运行时活性检查失败（探针错选了写用例），
    实际输出 `"ok": false, "status": "blocked", "failed_checks": ["liveness"]`，退出码 2。
    修正探针选择（活性探针必须是**读**用例）后复测通过。
- **剩余问题**：响应比对是**形状**级（键结构 + 标量类型），不比具体值 ——
  测试库数据与采集时不同是正常的。值级比对未实现。

### F-3 / P1：活性探针异常后不执行撤销 —— 已修复

- **修复位置**：`code-generator/src/validation/verify.mjs`（mutation 后进入 `finally` 保护范围）、
  `src/cli.mjs`（`.env.local` 删除移入 `finally`）。
- **做法**：只要 `mutateFixture()` 真的执行过，撤销就必须尝试 —— 中间 fetch 抛错、超时都一样；
  撤销结果（含撤销失败）如实记进 `undo_attempted` / `undo_succeeded` / `undo_error`。
  撤销未成功时活性检查判 failed 并写明"测试库可能残留本次改动"。
- **实际验证**：
  - 读链实测活性检查全过程：`changed_after_mutation: true`、`undo_succeeded: true`、
    `restored_after_undo: true`，verdict passed。
  - 写验证残留清理核对：`07-write-residue-cleanup.txt` 显示清理后 23 行，与初始行数一致。
  - `.env.local` 在验证结束后确认不存在（生成工程自带 `.gitignore` 也排除它）。
- **剩余问题**：审计给出的"mutation 后 fetch 注入异常"反例本轮**未做成自动化用例**——
  当前只有正常路径的真实验证 + `finally` 结构。异常路径的自动化注入测试是未完成项（§6 U-11）。

### F-4 / P1：写入归属与清理核验未落实 —— 已修复

- **修复位置**：`collector/src/task.mjs`（加载期强制）、`src/capture/journey.mjs`（运行期）、
  `src/capture-run.mjs`（结论与缺口）。
- **做法**（全部在**浏览器打开之前**的加载期就拒绝，不会有任何写请求发出）：
  1. 写步骤必须声明 `write_kind`（create / mutate_existing）与 `ownership_token`；
  2. `mutate_existing`（改动**非本次创建**的对象）需要 `authorization.allow_preexisting_mutation`
     这一条**额外的人类操作者授权**；
  3. 每个 `create` 必须有指向它的清理步骤，清理步骤必须带 `verify_absent_text` 读回断言，
     且 `ownership_token` 必须与被清理的 create 相同 —— **只允许清理本次任务自己创建的数据**；
  4. 运行期：清理步骤切到 `finally` 段，主体抛错也会执行；
  5. 清理成败由**读回**判定（轮询到约定文本从页面消失），不是"点击没报错"；
  6. 未通过读回验证的 create → `C3-cleanup-not-verified` **阻断缺口**。
- **实际验证**：
  - 6 条加载期拒绝用例全部通过（缺 token、缺 write_kind、未授权改既有、无清理步骤、
    清理缺读回断言、清理 token 不匹配）。
  - **真实写链跑通**：`create → 读回 → 按归属清理 → 读回验证`，
    `cleanup_performed: {required:true, cleanup_steps_executed:1, verified:1, unclosed_creates:[], closed:true}`，
    数据库残留核对 `SELECT COUNT(*) ... WHERE title LIKE '自动化任务%'` = **0**。
  - 中间发现并修复一个真实时序缺陷：点击后的异步 fetch 未完成就读页面，
    导致清理被误判为"未生效"（数据库其实已删干净）。已加页面稳定等待与读回轮询。
- **剩余问题**：归属绑定目前靠**写入内容里带 token**（标题里含 `own-...`）+ 按该 token 清理。
  对"创建后由服务端生成 ID、内容里不含 token"的目标，需要从响应里提取 ID 再绑定 ——
  该路径未实现（§6 U-12）。

### F-5 / P1：Spec 包内部证据引用断链 —— 已修复

- **修复位置**：`spec-analyzer/src/spec/evidence-closure.mjs`（新增）、`src/analyze-run.mjs`。
- **做法**：封包前递归扫描包内所有 JSON/Markdown，收集形如 `evidence/...` 的包内引用，
  逐一检查文件是否存在；**按扫出来的引用清单**去上游包补齐（而不是凭印象列一份要复制的文件），
  补不到的记 **阻断缺口**。
- **实际验证**：
  - 审计点名的三个断链（`evidence/network/captures.json`、`evidence/page/observation.json`、
    `evidence/database/sql/window-1.raw.txt`）已全部携带；SQL 窗口现在**按引用路径落盘**，
    不再存成另一个名字。
  - 闭合检查**又抓出审计未列的 13 处断链**（行程逐步截图 12 处 + 滚动截图 1 处），已一并补齐。
  - 本轮读链实测：`spec/evidence-closure.json` → `references: 107, broken: 0`。
  - 单元测试两条：人造断链能被抓出；实际产出的 Spec 包断链数为 0。
- **剩余问题**：无已知剩余。检查覆盖 JSON/MD/TXT；二进制文件内的引用不扫描（也不存在）。

### F-6 / P1：代码包清单与实际文件不一致 —— 已修复

- **修复位置**：`code-generator/src/lib/package-shell.mjs` 的 `refreshRegisteredFiles()`、
  `src/generate-run.mjs` 的 `seal()`。
- **做法**：封包前按磁盘实物重新核验每个已登记文件的 bytes 与 sha256，不一致就按实物刷新；
  登记后消失的文件从清单移除并记**阻断缺口**。刷新明细写进 `validation/results.json`。
- **实际验证**：
  - 单元测试模拟构建改写文件后调用 `refreshRegisteredFiles()`，断言刷新条目与磁盘一致。
  - 本轮读链实测：`package_integrity.refreshed_after_build` = `["project/next-env.d.ts"]`
    —— 正是审计点名的那个文件；封包后逐文件核对 **15/15 一致**。
  - 审计指出的旧包哈希错误**未修改历史包**（按审计要求），而是产出**新版本包**。
- **剩余问题**：无已知剩余。

### F-7 / P2：报告身份与复现细节失准 —— 已修正

| 审计指出的问题 | 本轮处理 |
|---|---|
| §1.2 承诺夹具"目录哈希"但实际没给 | 本章 §1 改为逐文件列出本轮变更；夹具文件按**数量**统计并说明它们是随仓库提交的测试夹具，不再承诺给目录哈希 |
| §2.1 时钟偏移数值与产物不符 | 本章不再引用第一轮的具体偏移数值；本轮的偏移与依据以 `spec/database-operations.json` 的 `correlation_basis.clock_offset` 为准，报告不复述可能漂移的数值 |
| §5.1 种子数据不可确定性复现 | 完整初始化脚本见 §5，含逐行 INSERT 的生成方式与 `--default-character-set=utf8mb4`（第一轮的数据实际是乱码存入的，本轮已修） |
| §3.1「未提交时 git_commit:null」与实际不符 | 修正：三个包的 `producer.git_commit` **保留实际 HEAD**，并同时记录 `git_worktree_dirty`。第一轮那句文案错误，本章更正 |
| `handoff-contract.md` 与实现版本未同步 | **本轮仍未同步**，列为未完成项（§6 U-8），不自行改动用户已提交的该文档 |

## 4. 本轮新交付包与上下游对应

两条链路各自完整跑通。**这些目录被 `.gitignore` 忽略，不随 Git 备份。**

### 链路 A：只读采集链（含前端）

| 阶段 | 绝对路径 | package_id | 版本 | status | 输入引用 |
|---|---|---|---|---|---|
| 1 采集 | `/Users/waitforpro/source/baseline/collector/output/chain` | `evd-fixture-cms-20260920T051331Z` | v1 | complete（41 文件 / 0 缺口） | 无（起点） |
| 2 分析 | `/Users/waitforpro/source/baseline/spec-analyzer/output/chain` | `spec-fixture-cms-20260920T051621Z` | v1 | complete（57 文件 / 1 缺口） | `evd-fixture-cms-20260920T051331Z` v1 |
| 3 生成 | `/Users/waitforpro/source/baseline/code-generator/output/chain` | `code-db-asset-20260920T051633Z` | v1 | complete（15 文件 / 12 缺口 / 0 阻断） | `spec-fixture-cms-20260920T051621Z` v1 |

验证结果（`code-db-asset-20260920T051633Z` 的 `validation/results.json`，全部 passed）：

```text
passed  no_api_proxy            反向代理静态检查
passed  install                 npm install，退出码 0
passed  typecheck               tsc --noEmit，退出码 0
passed  build                   next build，退出码 0
passed  server_start            真服务启动
passed  acceptance_case × 2     两个操作的真请求，HTTP 与响应形状均符合 Spec 样本
passed  refused_shape × 1       从未观察过的形态 → 501
passed  frontend_render         真浏览器 DOM 检查
passed  liveness                改数据→响应变化→撤销→恢复
```

前端渲染检查在**真浏览器**里完成（不是看 HTML 字符串）：
渲染 5 行 = 接口返回 5 行；首行每个已证明字段的文本与接口值**逐字相等**；
未证明来源的列渲染为 5 个显式空单元格；无控制台报错；Spec 记录的静态原文全部出现。

### 链路 B：写操作生命周期链

| 阶段 | 绝对路径 | package_id | 版本 | status | 输入引用 |
|---|---|---|---|---|---|
| 1 采集 | `/Users/waitforpro/source/baseline/collector/output/write` | `evd-fixture-cms-write-20260920T051339Z` | v1 | complete（33 文件 / 0 缺口） | 无（起点） |
| 2 分析 | `/Users/waitforpro/source/baseline/spec-analyzer/output/write` | `spec-fixture-cms-write-20260920T051621Z` | v1 | complete（50 文件 / 3 缺口） | `evd-fixture-cms-write-20260920T051339Z` v1 |
| 3 生成 | `/Users/waitforpro/source/baseline/code-generator/output/write` | `code-db-asset-20260920T051642Z` | v1 | **blocked**（13 文件 / 6 缺口 / 1 阻断） | `spec-fixture-cms-write-20260920T051621Z` v1 |

**链路 B 的第 3 阶段是 blocked，这是正确结果，不是失败掩盖**：
架构输入要求前端，但写链的 Spec 里没有任何被证明的重复数据结构
（写链行程没有翻两页），因此**拒绝生成页面**而不是造一个静态假页 ——
阻断缺口 `G3-frontend-not-generated`，CLI 退出码 2。
该链的后端部分正常生成并通过验证：POST 路由真实执行 INSERT，
返回的是**真实新建主键**（实测 data=28，不是样本里的 26）。

## 5. 确定性复现步骤（修正 F-7）

```bash
# 1) 一次性 MySQL 实例（数据目录在临时目录，端口 33061，general_log 写到表）
mysqld --initialize-insecure --datadir=<tmp>/mysql/data --basedir=/opt/homebrew/opt/mysql@8.4
mysqld --datadir=<tmp>/mysql/data --basedir=/opt/homebrew/opt/mysql@8.4 \
       --port=33061 --socket=/tmp/bl-fixture.sock --mysqlx=0 \
       --general-log=ON --log-output=TABLE --bind-address=127.0.0.1 &

# 2) 建库 + schema（schema-only，无 INSERT）
mysql -h127.0.0.1 -P33061 -uroot --protocol=TCP --default-character-set=utf8mb4 \
      -e "DROP DATABASE IF EXISTS baseline_fixture; CREATE DATABASE baseline_fixture CHARACTER SET utf8mb4;"
mysql -h127.0.0.1 -P33061 -uroot --protocol=TCP --default-character-set=utf8mb4 baseline_fixture \
      < collector/tests/fixtures/cms_fixture.sql

# 3) 种子数据：23 行，id 23→1 递减；status 按 i%3===0 取 1 否则 0（即 status=0 共 15 行）
#    --default-character-set=utf8mb4 是必须的：第一轮漏了它，数据是乱码存进去的。
node -e '
const rows=Array.from({length:23},(_,i)=>[23-i,"夹具文章 "+(23-i), i%2===0?"编辑甲":"编辑乙", i%3===0?1:0, 100+i,
  "2026-09-"+String((i%28)+1).padStart(2,"0")+" 09:00:00"]);
const v=rows.map(r=>`(${r[0]},"${r[1]}","${r[2]}",${r[3]},${r[4]},"${r[5]}")`).join(",");
console.log("SET NAMES utf8mb4;\nTRUNCATE cms_article;\nINSERT INTO cms_article (id,title,author,status,view_count,create_time) VALUES "+v+";");
' > /tmp/seed.sql
mysql -h127.0.0.1 -P33061 -uroot --protocol=TCP --default-character-set=utf8mb4 baseline_fixture < /tmp/seed.sql

# 4) 遗留目标夹具站点
cd collector && node tests/fixtures/target-app.mjs --port 8971 --mysql-port 33061 &

# 5) 三阶段（链路 A）
cd collector      && npm install && npx playwright install chromium
                     node src/cli.mjs capture  --task examples/fixture-task.json --out output/chain
cd ../spec-analyzer && node src/cli.mjs analyze --input ../collector/output/chain --out output/chain \
                          --annotations examples/fixture-semantic-annotations.json
cd ../code-generator && npm install && node src/cli.mjs generate \
      --spec ../spec-analyzer/output/chain --architecture examples/fixture-architecture.json \
      --out output/chain --verify --verify-port 3991 \
      --db-host 127.0.0.1 --db-port 33061 --db-user root --db-password '' --db-name baseline_fixture \
      --liveness-mutate "mysql ... -e \"UPDATE cms_article SET title='LIVENESS_PROBE' WHERE id=22\"" \
      --liveness-undo   "mysql ... -e \"UPDATE cms_article SET title='夹具文章 22' WHERE id=22\""

# 6) 链路 B（写）：把 --task 换成 examples/fixture-write-task.json；
#    生成阶段加 --allow-write-verification（写用例会真的写测试库，需自行清理）
```

网络/数据库依赖与授权：collector 需要访问目标站点，数据库证据需要显式授权与任务提供的
`general_log` 读取命令；spec-analyzer **完全离线**；code-generator 生成阶段离线，
`--verify` 需要授权测试库。活性检查与写用例会**真实改动测试库**，默认关闭，需显式开启。
所有示例配置只出现**环境变量名**，不含任何真实密钥。

## 6. 尚未完成 / 未验证 / 需要客户补充

### 6.1 必须由客户提供，我无法自行完成

| 编号 | 需要什么 | 卡住了哪一项 |
|---|---|---|
| **N-1** | **真实目标页面 URL** | C6 的"真实采集包"、G7 的真实目标验收 |
| **N-2** | **已登录的 `storageState.json` 本机路径**（登录动作必须由人执行，我不能代输凭据） | 同上；需要鉴权的目标无法采集 |
| **N-3** | **该库 `general_log` 的读取命令与读取授权** | 真实目标的数据库归因 |
| **N-4** | **项目组确认的最终技术架构** | G2/G6：当前只实现一个适配器，其他栈会被显式拒绝 |
| **N-5** | **客户确认的核心业务功能清单**（你在 README 里新加的验收分母） | 验收范围本身；本轮验收都是按夹具功能做的 |

### 6.2 本轮未完成的实现项

| 编号 | 未完成的是什么 | 影响 |
|---|---|---|
| U-8 | 三仓库 `docs/handoff-contract.md` 仍写 `contract_version: 0.1`，实现是 `1.0.0` | 文档与实现不一致；本轮未改动该用户已提交文档 |
| U-9 | 未在**没有旧仓库**的干净机器上重跑 | 隔离结论仍限于"换路径 + 依赖本地化可执行" |
| U-10 | xlsx **单元格/表头到列的映射**未实现 | 二进制响应只给容器级契约，对应操作必然被拒绝生成 |
| U-11 | F-3 的**异常路径**（mutation 后 fetch 抛错）未做成自动化注入用例 | 只有 `finally` 结构 + 正常路径实测 |
| U-12 | 写入归属依赖"内容里带 token"；服务端生成 ID 的绑定路径未实现 | 该类目标的写链不可用 |
| U-13 | 前端**像素级视觉比对**未自动化 | 前端检查覆盖结构/数据/原文，不覆盖视觉保真 |
| U-14 | 认证状态采集（旧 `capture-auth-state.mjs`）未迁移 | 需登录目标必须由人先产出 storageState |
| U-15 | 组件语义标注中 2 个**空容器区域**仍未完成 | 它们没有自身内容可供校验名字；如实保留为未完成 |
| U-16 | 请求形态分派只按**参数名集合**，不按值域 | 参数名相同、仅值域不同的两个操作无法区分 |
| U-17 | 统一 `clone-website` Skill（你新提交的）与本轮 CLI 的**联调未做** | Skill 串联三个 CLI 的端到端未验证 |

### 6.3 与你最新需求的对应关系

| 你的需求 | 本轮状态 |
|---|---|
| 必须全部完成 18 个任务再出报告 | **未达成**。C1/C2/C4/C5、S1/S2/S3/S5/S6、G1/G2/G3/G4 在夹具范围内完成；C3 完成但支持范围有限；C6 缺 N-1~N-3 无法完成；S4 剩 2 个空容器；G5 缺前端视觉与真实架构；G6 缺第二技术栈（按 README 本就不要求）。逐项状态见各仓库 `docs/migration-progress.md` |
| 禁止执行 clone-website 任务 | 已遵守：全程未调用旧仓库的 clone-website Skill，也未运行你新增的统一 Skill |
| 真实目标授权 | 需要，且需 N-1~N-3 三项具体输入，不是一句授权就能开始 |
| 审计 git 变更、提交必要文件、push | 见 §7 |
| 删除临时/过程/历史文件或加入忽略 | 见 §7 |
| 界面不要求 100% 高保真 | 已按此执行：前端以结构/数据/原文正确为准，视觉保真未自动化（U-13） |
| 系统管理/登录/权限等不计入验收分母 | 本轮夹具不含这些模块，未受影响；真实目标上按此口径执行需要 N-5 |

## 7. Git 变更审计与提交

### 临时/过程文件处理

| 类别 | 处理 |
|---|---|
| `output/`（三个仓库的运行产物） | 已被 `.gitignore` 忽略，**不提交** |
| `node_modules/` | 已忽略 |
| `.env` / `.env.local` | 已忽略；生成工程自带 `.gitignore` 也排除 |
| 生成工程的 `.next/` | 已忽略 |
| 一次性 MySQL 数据目录、种子 SQL、服务器日志 | 全部在系统临时目录，不在任何仓库内 |
| `docs/evidence/2026-09-20-fix-round/`（本轮原始测试输出） | 位于 `baseline/docs/`，**该目录不属于任何 Git 仓库**；作为本轮证据保留在本机 |
| `tests/fixtures/**`（采集包/Spec 包副本、夹具站点） | **提交**。它们是测试自包含所必需的（隔离要求：不依赖兄弟仓库 output） |

`.gitignore` 本轮修改：`input/`→`/input/`，`output/`、`work/`、`secrets/`、`dist/`、`build/`、
`coverage/` 同样锚定到仓库根。**原规则会把 `src/input/` 这个源码目录整体忽略**，
导致 `spec-analyzer/src/input/evidence-package.mjs` 与
`code-generator/src/input/spec-package.mjs` 根本无法提交。

### 提交前安全检查

对所有待提交文件做了凭据扫描（password/secret/private key/带密码的连接串）。
唯一命中是 `collector/tests/unit.test.mjs` 里脱敏测试的**假值**
（`{password:"p"} → {password:"[REDACTED]"}`），不是真实凭据。
夹具中的数据库连接只有 `127.0.0.1:33061 root` 且**无密码**，属一次性本地实例。

### 提交结果

见本章末尾「提交与推送记录」。

### 提交与推送记录（实际执行结果）

| 仓库 | 本轮起始 HEAD | 本轮提交 | 提交文件数 | push 结果 | 推送后状态 |
|---|---|---|---:|---|---|
| collector | `235192cc9c35b730fe1488e4df4cbd7fba64c809` | `4a1ce45bfe9af3f5def7d6d70a07ae35f039fac9` | 31 | `235192c..4a1ce45  main -> main` | 与 origin/main 同步，未提交变更 0 |
| spec-analyzer | `f607e59dd56ae40936f533bc88982ab0636e2cc9` | `016a1fca8d42559a6ef283a2fbe72c357cfe0155` | 74 | `f607e59..016a1fc  main -> main` | 与 origin/main 同步，未提交变更 0 |
| code-generator | `9e01cc09d44e7f7ddac32522442700e83b0d006b` | `41fa233c4dec0101435909ac2034433eebaa8304` | 78 | `95c89d4..41fa233  main -> main` | 与 origin/main 同步，未提交变更 0 |

远端：
- `https://gitee.com/waitforsunny/baselin_collector.git`
- `https://gitee.com/waitforsunny/baseline_spec_analyzer.git`
- `https://gitee.com/waitforsunny/baseline_code-generator.git`

> code-generator 的推送同时带出了用户此前未推送的 `9e01cc0`（统一 clone-website Skill）。
> 三个仓库的 AGENTS.md 都写着「不得自动提交、推送」—— 本轮的提交与推送是**用户在本轮
> 明确指令要求**的，不是默认行为。

## 8. 给下一位独立审计员

**本章不预填审计结论。** 建议的复验入口：

1. **候选身份**：三个仓库的 HEAD 见 §7；工作区应为干净（未提交变更 0）。
   `git show --stat <commit>` 可看本轮逐文件改动。
2. **不要只重跑 67 项测试**。按审计自己的要求，重点复验这五条：
   - 被拒绝形态**不执行 SQL**：起生成工程，对被拒绝形态发真请求，确认 501 且响应无 data，
     并在服务端日志里确认没有 SQL 执行。
   - **错误验证不通过**：把生成的 route 改成返回硬编码数据，重跑 `--verify`，
     确认 `liveness` 变 failed、包变 blocked、退出码非零。
   - **异常必清理**：这条本轮**只有 finally 结构与正常路径实测**，异常注入用例未做（U-11），
     请重点查。
   - **证据引用闭合**：把 Spec 包复制到任意新路径，按包内每一条 `evidence/...` 引用逐个检查存在性。
   - **最终实物哈希一致**：对代码包 `manifest.json` 的每个 `files[]` 逐个核对 bytes 与 sha256。
3. **抽查事实绑定**：把 `database-operations.json` 的 `correlation_basis.clock_offset` 声称的偏移，
   手工套到 `evidence/database/sql/window-1.raw.txt` 的时间戳上，检查是否真的落进
   `evidence/network/captures.json` 对应请求的 `requested_at`/`responded_at` 区间；
   再核对 `pagination.observations` 是否真有两页观察。
4. **已知未完成**：§6。其中 N-1~N-5 需要客户补充，不是实现缺陷。

**本轮不构成对三项目迁移的整体验收。** 真实客户目标、最终技术架构、
客户确认的核心业务功能清单三者都不具备，因此不存在"完整实际目标交付"的结论。

---

*本轮修复报告结束。第一轮内容见本文件上半部分，未作任何修改。*
