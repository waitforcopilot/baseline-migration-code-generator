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
- 组合查询：见下节“组合查询”。
- 样式只是最小可读样式，不还原目标页面。
- `--verify` 对该模式做只读渲染检查（行数与接口一致、声明的控件在、无错误块）；点击后的读写交互需在副本库上用端到端脚本验证。

## 批量删除（有 Spec 列表绑定时）

批量删除操作 = 有列表绑定（`kind: "list"`，如 `comma_list_to_in_list`）的 DELETE；参数名取列表绑定的 `source_path`，分隔符取绑定的 `separator`。渲染行首复选框（`data-action="select-row"`）和“批量删除”按钮（`data-action="batch-delete"`）：未选中时禁用，确认后用分隔符拼接选中行主键调用 DELETE，成功后刷新并清空选择。需要会话头时同写操作规则（架构 `frontend.request_headers` 显式给值）。没有该操作 → 不渲染并记 `G3-functional-batch-delete-missing`。

## 主子表嵌套请求体（表单字段）

Spec 的 body 参数可以是 array/object（如 `demo03courses`、`demo03grade`），而数据库契约把它们绑定到展平路径叶子（`demo03courses[0].name`、`demo03grade.teacher`）。表单据此渲染**叶子输入**（标签用路径），不渲染整个 array/object：

- 路径规则与后端路由一致：`[n]` 是数组下标，其余是对象键；提交时按路径还原嵌套请求体（`{"demo03courses":[{"name":..,"score":..}],"demo03grade":{"name":..,"teacher":..}}`）。叶子类型沿用现有推断：日期转换绑定 → `datetime`；Spec 示例值是数字 → `number`；长文本 → `textarea`；其余按文本发送（示例值是字符串 `"90"` 就发字符串）。每个字段仍必填。
- 页面只在存在嵌套叶子时内联 `setAtPath` / `valueAtPath` / `buildRequestBody`（源码常量 `NESTED_BODY_HELPERS_SOURCE`，纯函数，测试与验证脚本去掉类型后执行同一份）；单表页面（字段无 `[ ]` 或 `.`）生成物与未支持嵌套前逐字节相同。
- **修改（update）**：路由要求 body 里还有子表标识（如 `demo03courses[0].id`、`.studentId`、`demo03grade.id`）。这些值只能来自子表读取操作；当 Spec 里没有可用的子表读取路由（数据库绑定不完整、被生成器拒绝）时页面拿不到，**不编造**：修改表单把所有嵌套叶子列为必填输入，标签注明“需手工提供，Spec 未采集到子表读取”，并记缺口 `G3-functional-update-child-ids-manual`。将来若有子表读取路由，应用它回填（当前未实现）。

## 多个读操作与子表读取回填
- 主表对象读：单对象读候选先排除“子表读取”（读的表+参数列 = create 里以主 INSERT 生成键填充的外键列），再取与列表字段重合数唯一最高者；并列不猜，记 `G3-functional-get-ambiguous`，修改/删除/批删不渲染。
- 修改表单的嵌套叶子：若存在子表读取（同上外键证据，父表 = 主表读取的表），编辑时用行主键调用它回填，返回字段按数据库列对应到叶子；数组响应只取 `[0]`，失败/空数组/缺字段则该叶子留空、标签保持“需手工提供”。无外键证据则不回填（`G3-functional-update-child-ids-manual`），有则记 `G3-functional-update-child-backfill`。

## 无分页列表（响应 data 是裸数组，如树表）

- 驱动选择：先找“只有 pageNo+pageSize 形状”的分页列表（行为不变）；没有时，退而用**无参数的列表读**（GET、没有任何 query 参数、响应 `data_path=data` 且 `payload_kind=array`、`response_mappings` 里有 `data[].<字段>`）。两种都找不到才拒绝（`G3-frontend-not-generated`）。多个无参数数组读并列（取同路径带过滤形状最多者）仍并列时不猜，拒绝。
- 列 = `data[].<字段>`；页面不渲染翻页控件、总数，不发 pageNo/pageSize；`CONFIG.list` 只有 `path`。
- 过滤：同路径、同方法的其它已生成数组读形状，沿用“一次一个条件、提交的参数名集合必须与某个已生成形状完全一致”；重置 = 清条件并重新加载无参数形状。新增/修改/删除/批量删除的派生规则不变（无批量删除操作 → 不渲染并记缺口）。
- 树结构不做树形渲染：朴素扁平表格，父级引用列只是普通一列；缺口 `G3-functional-flat-list-for-tree` 说明这一点。
- 分页页面（demo01/demo03）的生成物与此前逐字节相同；测试见 `tests/functional-page-flat-list.test.mjs`。

## 组合查询

- 查询表单为每个**单参数**过滤项各渲染一个输入；多参数形状（如 Spec 观察到的 name+sex）不另渲染控件，但进入 `CONFIG.shapes`。
- `search()`：把已填查询项的名称集合排序后，与 `CONFIG.shapes` 精确匹配；命中（单项或已观察的组合）→发请求，未命中（如三项同时填写、未采集的两项组合）→提示“未发送请求”，不发出生成路由会拒绝的形状。翻页沿用当前已应用的形状。
- 缺口：存在多参数形状时记非阻断的 `G3-functional-filter-combinations`（列出会发请求的已观察组合；未采集组合的原系统行为 NOT_PROVEN）；没有任何多参数形状时记 `G3-functional-filter-single-shape`。不再产出 `G3-functional-filter-skipped-*`（它曾错写“页面不渲染”）。
- 校验：`tests/functional-page.test.mjs` 提取页面 `search()` 源码执行，覆盖命中/未命中。

## 子表可选行（applies_when）

- 当 create 操作的数据库契约里语句带 `applies_when`（请求体数组长度适用条件）时，表单里该数组下标 > 0 的叶子（如 `demo03courses[1].name`）标为**可选行**：整行字段都留空 → 请求体省略该行；只填一部分 → 提示“该行字段需全部填写”，不发请求；第 k 行有内容而前一行为空 → 提示按顺序填写。行数不超过 `all_observed_lengths` 的最大值。
- 修改表单不变：仍只回填/修改第 1 行。缺口 `G3-functional-create-optional-rows` 记录观察到的长度；其它长度后端返回 501 NOT_PROVEN。
- 没有 `applies_when` 的操作与页面生成物与改动前逐字节相同。测试：`tests/applies-when.test.mjs`。
