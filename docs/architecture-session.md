# 架构输入：会话来源（可选）

Spec 里 `source: "session"` 的参数（例如写语句的 `updater = :session_user_id`）不是请求参数，生成器不会凭空补默认身份。
会话来源由项目组在架构输入 JSON 里声明：

```json
"session": { "user_id": { "source": "request_header", "header": "x-session-user-id" } }
```

- 目前只支持 `request_header`：生成路由从该请求头读取会话用户 id，缺失、为空、全空白或含逗号（多值拼接）时在执行任何 SQL 之前返回 400。
- 没有该声明时，凡绑定含 session 来源的操作被拒绝，原因“架构未声明会话来源”，责任归项目组架构输入。
- 生成路由不做认证：任何调用方都可以声明会话用户。每个这样的操作会带非阻断缺口 `G5-session-source-<operation_id>` 如实说明。
- 验证：`generate --verify` 时用 `--verify-session-user <值>` 给每个验收用例补上该请求头（只用于验证；值不进交付包）。
