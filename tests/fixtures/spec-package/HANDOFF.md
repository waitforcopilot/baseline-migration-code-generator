# Spec 交接文档 / Spec-analyzer HANDOFF

## 身份与范围

| 项 | 值 |
|---|---|
| package_id | `spec-fixture-cms-20260920T051621Z` |
| package_version | 1 |
| status | **complete** |
| producer | spec-analyzer 0.1.0 @ f607e59dd56ae40936f533bc88982ab0636e2cc9（工作区有未提交改动） |
| 源页面 | `http://127.0.0.1:8971/article` |
| 采集范围 | DB_ASSET |

## 输入（只读）

| 项 | 值 |
|---|---|
| 上游包 | `evd-fixture-cms-20260920T051331Z` v1（complete） |
| 读取位置 | `/Users/waitforpro/source/baseline/collector/output/chain` |
| contract_version | 1.0.0 |
| 文件引用校验 | 全部存在且 sha256 一致（不一致会直接拒绝分析） |

本阶段**不访问原目标**：不发 HTTP、不连数据库、不读旧 Run。输入包全程只读，未被修改。

## 交付文件

| 相对路径 | 用途 | 字节 |
|---|---|---:|
| `evidence/network/captures.json` | 原始网络采集（只读支持材料，来自采集包） | 11925 |
| `evidence/api-samples/get-api-article-page-shape-09c5cb06b1f1.sample.json` | 操作 get-api-article-page-shape-09c5cb06b1f1 的成功响应样本（脱敏，来自采集包） | 643 |
| `evidence/api-samples/get-api-article-page-shape-eb649526e8b8.sample.json` | 操作 get-api-article-page-shape-eb649526e8b8 的成功响应样本（脱敏，来自采集包） | 643 |
| `spec/api-operations.json` | 精确 API 操作契约 | 6760 |
| `evidence/database/ddl/cms_fixture.sql` | 客户 DDL 原件（只读支持材料） | 806 |
| `spec/database-schema.json` | 数据库结构契约（来源：客户提供的 DDL） | 4058 |
| `evidence/database/sql/window-1.raw.txt` | SQL 日志窗口原件（只读支持材料） | 1526 |
| `spec/database-operations.json` | 参数化数据库操作契约 | 19273 |
| `evidence/page/observation.json` | 页面观察原件（只读支持材料，来自采集包） | 149007 |
| `spec/components.json` | 机器可读的页面/组件 Spec（生成器消费） | 155695 |
| `spec/PAGE_TOPOLOGY.md` | 页面拓扑 | 2012 |
| `spec/components/header-region-1.spec.md` | 组件 Spec：region-1 | 3243 |
| `evidence/page/screenshots/region-region-1.png` | 区域 region-1 截图（只读支持材料） | 4754 |
| `spec/components/nav-region-2.spec.md` | 组件 Spec：region-2 | 3460 |
| `evidence/page/screenshots/region-region-2.png` | 区域 region-2 截图（只读支持材料） | 5059 |
| `spec/components/main-region-3.spec.md` | 组件 Spec：region-3 | 3143 |
| `evidence/page/screenshots/region-region-3.png` | 区域 region-3 截图（只读支持材料） | 56683 |
| `spec/components/section-search.spec.md` | 组件 Spec：region-4 | 4199 |
| `evidence/page/screenshots/region-region-4.png` | 区域 region-4 截图（只读支持材料） | 6212 |
| `spec/components/section-region-5.spec.md` | 组件 Spec：region-5 | 3850 |
| `evidence/page/screenshots/region-region-5.png` | 区域 region-5 截图（只读支持材料） | 6587 |
| `spec/components/section-region-6.spec.md` | 组件 Spec：region-6 | 3076 |
| `evidence/page/screenshots/region-region-6.png` | 区域 region-6 截图（只读支持材料） | 42631 |
| `spec/components/table-region-7.spec.md` | 组件 Spec：region-7 | 5963 |
| `evidence/page/screenshots/region-region-7.png` | 区域 region-7 截图（只读支持材料） | 38594 |
| `spec/components/footer-region-8.spec.md` | 组件 Spec：region-8 | 3714 |
| `evidence/page/screenshots/region-region-8.png` | 区域 region-8 截图（只读支持材料） | 3201 |
| `evidence/page/screenshots/full-page.png` | 整页截图（只读支持材料） | 68905 |
| `evidence/page/assets.json` | 页面资产索引（只读支持材料） | 1990 |
| `spec/BEHAVIORS.md` | 行为（实际观察结果） | 1942 |
| `spec/behaviors.json` | 机器可读的行为 Spec（生成器消费） | 11519 |
| `evidence/ui/journey.json` | 行程证据（只读支持材料） | 32434 |
| `spec/acceptance-cases.json` | 验收用例：前置、输入、预期、证据来源 | 7511 |
| `spec/spec-manifest.json` | Spec 各入口与缺口索引 | 3704 |
| `spec/SPEC-INDEX.md` | Spec 索引 | 1962 |
| `evidence/page/assets/inline-bc7cc0fc8b1c145e.svg` | Spec 引用的证据（按引用自动从采集包补齐） | 136 |
| `evidence/page/assets/inline-70e94561ff3fff5d.svg` | Spec 引用的证据（按引用自动从采集包补齐） | 137 |
| `evidence/ui/screenshots/next-page-unfiltered-before.png` | Spec 引用的证据（按引用自动从采集包补齐） | 68926 |
| `evidence/ui/screenshots/next-page-unfiltered-after.png` | Spec 引用的证据（按引用自动从采集包补齐） | 68685 |
| `evidence/ui/screenshots/prev-page-unfiltered-before.png` | Spec 引用的证据（按引用自动从采集包补齐） | 68685 |
| `evidence/ui/screenshots/prev-page-unfiltered-after.png` | Spec 引用的证据（按引用自动从采集包补齐） | 69007 |
| `evidence/ui/screenshots/select-status-draft-before.png` | Spec 引用的证据（按引用自动从采集包补齐） | 69007 |
| `evidence/ui/screenshots/select-status-draft-after.png` | Spec 引用的证据（按引用自动从采集包补齐） | 69020 |
| `evidence/ui/screenshots/click-search-before.png` | Spec 引用的证据（按引用自动从采集包补齐） | 69020 |
| `evidence/ui/screenshots/click-search-after.png` | Spec 引用的证据（按引用自动从采集包补齐） | 69400 |
| `evidence/ui/screenshots/click-next-page-before.png` | Spec 引用的证据（按引用自动从采集包补齐） | 69400 |
| `evidence/ui/screenshots/click-next-page-after.png` | Spec 引用的证据（按引用自动从采集包补齐） | 66453 |
| `evidence/ui/screenshots/click-refresh-icon-before.png` | Spec 引用的证据（按引用自动从采集包补齐） | 66453 |
| `evidence/ui/screenshots/click-refresh-icon-after.png` | Spec 引用的证据（按引用自动从采集包补齐） | 66453 |
| `evidence/ui/screenshots/click-export-opens-dialog-before.png` | Spec 引用的证据（按引用自动从采集包补齐） | 66453 |
| `evidence/ui/screenshots/click-export-opens-dialog-after.png` | Spec 引用的证据（按引用自动从采集包补齐） | 72649 |
| `evidence/ui/screenshots/click-disabled-bulk-delete-before.png` | Spec 引用的证据（按引用自动从采集包补齐） | 72649 |
| `evidence/ui/screenshots/click-disabled-bulk-delete-after.png` | Spec 引用的证据（按引用自动从采集包补齐） | 72649 |
| `evidence/page/screenshots/scroll-scroll-0-bottom.png` | Spec 引用的证据（按引用自动从采集包补齐） | 38714 |
| `spec/evidence-closure.json` | 包内证据引用闭合检查结果 | 1264 |
| `spec/schema-validation.json` | 稳定入口的 JSON Schema 校验结果 | 644 |

## 事实 / 分析边界

- `spec/api-operations.json`：请求形状、参数、响应样本引用 —— 直接来自采集事实。
- `spec/database-operations.json`：**分析结论**。SQL 归因依据写在 `correlation_basis`，
  包括推导出的时钟偏移与其依据、未归因语句及原因。归因不成立的语句不会被硬塞给某个请求。
- `spec/components/*.spec.md`：机械部分（几何、计算样式、DOM 结构、原文）已生成；
  语义命名 / 交互意图 / 复用判断仍是 `AGENT_TODO`，未完成。
- 任何 `NOT_PROVEN` / `未测量（NOT_MEASURED）` 都是真结论，不得被下游当作「可以自己定」。

## 就绪结论（唯一来源：spec/spec-manifest.json 的 readiness）

| 项 | 值 |
|---|---|
| 操作总数 | 2 |
| 响应契约有观察证据 | 2 |
| 数据库绑定完整 | 2 |
| 可被生成器消费 | `get-api-article-page-shape-09c5cb06b1f1`、`get-api-article-page-shape-eb649526e8b8` |
| **必须被拒绝生成** | 无 |

## 缺口与退回项

| id | 缺什么 | 原因 | 影响 | 责任阶段 | 阻断 |
|---|---|---|---|---|---|
| `S4-component-spec-agent-todo` | 2 份组件 Spec 的语义命名 / 交互意图 / 复用判断尚未完成：region-3, region-6 | 语义标注来自显式输入文件并逐条通过证据校验；未通过的已列在 rejected 里，未被合并。 | 这些区域没有可验证的语义名；生成器只用机器 id，不对外展示语义名。 | spec-analyzer（Agent 编写环节） | 否 |

`inherited:` 前缀的缺口原样来自上游采集包，未被本阶段改写或降级。

## 下游接收

code-generator 只读接收本包。必须遵守 `spec/spec-manifest.json` 的 `readiness`：
列在 `operations_must_be_refused` 里的操作**必须显式拒绝生成**，不得填默认值、
不得硬编码数据、不得用透明代理冒充独立后端。需要补证时退回具体缺项，
由 collector 重新采集、spec-analyzer 产出新版本 Spec 包。

