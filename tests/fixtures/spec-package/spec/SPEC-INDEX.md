# Spec 索引 / SPEC-INDEX

**Spec 包：** `spec-fixture-cms-20260920T051621Z` v1

## 入口

| 契约 | 路径 | 状态 |
|---|---|---|
| api_operations | `spec/api-operations.json` | PRESENT |
| database_schema | `spec/database-schema.json` | PRESENT |
| database_operations | `spec/database-operations.json` | PRESENT |
| page_topology | `spec/PAGE_TOPOLOGY.md` | PRESENT |
| behaviors | `spec/BEHAVIORS.md` | PRESENT |
| components_markdown | `spec/components/` | PRESENT（8） |
| components | `spec/components.json` | PRESENT |
| behaviors_machine | `spec/behaviors.json` | PRESENT |
| acceptance_cases | `spec/acceptance-cases.json` | PRESENT |

## 操作

| operation_id | method | path | 响应契约 | 数据库绑定 | 缺什么 |
|---|---|---|---|---|---|
| `get-api-article-page-shape-09c5cb06b1f1` | GET | `/api/article/page` | OBSERVED | 完整 | — |
| `get-api-article-page-shape-eb649526e8b8` | GET | `/api/article/page` | OBSERVED | 完整 | — |

## 组件 Spec

| 文件 | region | AGENT_TODO 是否未完成 |
|---|---|---|
| `spec/components/header-region-1.spec.md` | `region-1` | **是** |
| `spec/components/nav-region-2.spec.md` | `region-2` | **是** |
| `spec/components/main-region-3.spec.md` | `region-3` | **是** |
| `spec/components/section-search.spec.md` | `region-4` | **是** |
| `spec/components/section-region-5.spec.md` | `region-5` | **是** |
| `spec/components/section-region-6.spec.md` | `region-6` | **是** |
| `spec/components/table-region-7.spec.md` | `region-7` | **是** |
| `spec/components/footer-region-8.spec.md` | `region-8` | **是** |

## 缺口

| id | 缺什么 | 影响 | 责任阶段 | 阻断 |
|---|---|---|---|---|
| `S4-component-spec-agent-todo` | 2 份组件 Spec 的语义命名 / 交互意图 / 复用判断尚未完成：region-3, region-6 | 这些区域没有可验证的语义名；生成器只用机器 id，不对外展示语义名。 | spec-analyzer（Agent 编写环节） | 否 |

