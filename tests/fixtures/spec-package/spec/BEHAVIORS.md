# 行为 / BEHAVIORS

> 每一条都是**实际观察到的结果**，不是设计意图。`status` 非 ok 的步骤如实保留。
> 证据来源：`evidence/ui/journey.json`。

| step | 操作 | 目标控件身份 | 实际结果 | 触发的 API 操作 | 前 URL → 后 URL | 弹窗变化 |
|---|---|---|---|---|---|---|
| `next-page-unfiltered` | click | 下一页 | **ok** | `get-api-article-page-shape-09c5cb06b1f1` | `http://127.0.0.1:8971/article` → `http://127.0.0.1:8971/article` | 0 → 0 |
| `prev-page-unfiltered` | click | 上一页 | **ok** | `get-api-article-page-shape-09c5cb06b1f1` | `http://127.0.0.1:8971/article` → `http://127.0.0.1:8971/article` | 0 → 0 |
| `select-status-draft` | select | 全部草稿已发布 | **ok** | 无 | `http://127.0.0.1:8971/article` → `http://127.0.0.1:8971/article` | 0 → 0 |
| `click-search` | click | 查询 | **ok** | `get-api-article-page-shape-eb649526e8b8` | `http://127.0.0.1:8971/article` → `http://127.0.0.1:8971/article` | 0 → 0 |
| `click-next-page` | click | 下一页 | **ok** | `get-api-article-page-shape-eb649526e8b8` | `http://127.0.0.1:8971/article` → `http://127.0.0.1:8971/article` | 0 → 0 |
| `click-refresh-icon` | click | 刷新 | **ok** | `get-api-article-page-shape-eb649526e8b8` | `http://127.0.0.1:8971/article` → `http://127.0.0.1:8971/article` | 0 → 0 |
| `click-export-opens-dialog` | click | 图标 svg | **ok** | 无 | `http://127.0.0.1:8971/article` → `http://127.0.0.1:8971/article` | 0 → 1 |
| `click-disabled-bulk-delete` | click | 批量删除 | **disabled**：control is disabled; no interaction was performed | 无 | `http://127.0.0.1:8971/article` → `http://127.0.0.1:8971/article` | 1 → 1 |

## 未观察到的行为

本文件只记录本次采集实际走过的步骤。任何未出现在上表的交互，其行为**未证明**，
下游不得据此实现；需要时退回 collector 补采具体控件与操作。

