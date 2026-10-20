# 功能性页面（`frontend.mode: "functional"`）

目标是**功能交互齐全**，不求页面效果还原。默认模式（`visual`，视觉组件 Spec 驱动）不变；`functional` 由已生成的后端操作（API 契约 + 数据库契约）直接派生一个朴素的 CRUD 页面，不依赖组件 Spec 的列绑定。

```json
"frontend": { "framework": "next", "route_path": "/contact", "mode": "functional",
              "request_headers": { "x-session-user-id": "9001" } }
```

## 派生规则（全部来自 Spec，不写死表名/字段名）

- **列表**：已生成的“只有 pageNo+pageSize 形状”的分页操作；列 = 其 `response_mappings` 的 `data.list[].<字段>`；不渲染采集到的样本行。列头文案取 Spec 页面分析里表头那一行的观察文案，**按列序**与字段对应（字段数或字段数+1）；对不上用字段名（缺口 `G3-functional-header-text-by-order` / `-by-field-name`）。
- **查询**：其它已生成分页形状里的单个过滤参数；提交时参数名集合必须与某个已生成形状**完全一致**，否则不发请求并提示（不发出生成路由会 501 的形状）。重置 = 清条件并重新加载无过滤形状。翻页沿用当前已应用的形状。多值参数（如 createTime 起止）按 Spec 绑定数渲染多个输入。
- **新增/修改/删除**：由已生成的 create(POST + insert_generated_key)、get(单对象读)、update(PUT/PATCH)、delete(DELETE ?id=) 派生。主键由 get 的 query 参数 → 绑定列 → 列表字段推导。修改前先调 get 取值填表。**批量删除**仅当存在已生成的批量删除操作（单个逗号串 query 参数）时渲染，否则缺口 `G3-functional-batch-delete-missing`。
- **没生成的操作 → 对应控件不渲染 + 缺口**（`G3-functional-create-missing` 等），不渲染会失败的假按钮。
- 每个控件带 `data-testid` / `data-action`（`search`、`reset`、`page-prev`、`page-next`、`create`、`edit`、`delete`、`batch-delete`、`create-submit`、`edit-submit`）。

## 假设与限制

- **请求头**：`tenant-id` 等取 Spec 观察到的 header 绑定值（缺口 `G3-functional-header-default-*`）。**会话头**（架构 `session.user_id`）页面不能写死用户 id：必须由 `frontend.request_headers` 显式给出值——它是配置值，不是登录用户（缺口 `G3-functional-session-config`）；没给就不渲染需要会话的写控件（`G3-functional-write-controls-no-session`）。页面没有登录/认证。
- **失败反馈**：只显示 `HTTP <状态>：<响应体原文前 200 字>`。Spec 没有观察失败路径的业务文案（NOT_PROVEN），不编造（`G3-functional-failure-feedback`）。
- 只支持“一次一个过滤条件”（Spec 只观察到单参数形状）；组合查询不发请求。
- 样式只是最小可读样式，不还原目标页面。
- `--verify` 对该模式做只读渲染检查（行数与接口一致、声明的控件在、无错误块）；点击后的读写交互需在副本库上用端到端脚本验证。

## 批量删除（有 Spec 列表绑定时）

批量删除操作 = 有列表绑定（`kind: "list"`，如 `comma_list_to_in_list`）的 DELETE；参数名取列表绑定的 `source_path`，分隔符取绑定的 `separator`。渲染行首复选框（`data-action="select-row"`）和“批量删除”按钮（`data-action="batch-delete"`）：未选中时禁用，确认后用分隔符拼接选中行主键调用 DELETE，成功后刷新并清空选择。需要会话头时同写操作规则（架构 `frontend.request_headers` 显式给值）。没有该操作 → 不渲染并记 `G3-functional-batch-delete-missing`。
