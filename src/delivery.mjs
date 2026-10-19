/** DELIVERY.md 与 HANDOFF.md 生成。每一格由本次实际产物与实际验证结果填充。 */

function cell(value) {
  return String(value ?? "—").replaceAll("|", "\\|").replaceAll("\n", " ");
}

function checkRow(label, result) {
  if (!result) return `| ${label} | 未执行 | — | — |`;
  return `| ${label} | \`${cell(result.command)}\` | ${result.exit_code === 0 ? "**0（通过）**" : `**${result.exit_code}（失败）**`} | ${result.duration_ms}ms |`;
}

export function renderDelivery({ writer, implementationMap, architecture, validation }) {
  const lines = [
    "# 交付说明 / DELIVERY",
    "",
    "## 这是什么",
    "",
    `本包是 \`${cell(architecture.adapter_id)}\` 适配器从 Spec 包生成的**后端**工程及其实际验证结果。`,
    "生成工程在 `project/`，是独立交付物，不包含生成器自身源码、旧 Run 绝对路径、认证缓存或 `.next` 缓存。",
    "",
    "## 依赖与运行",
    "",
    "```bash",
    `cd project && ${cell(architecture.package_manager)} install`,
    "```",
    "",
    "复制 `project/.env.example` 为 `project/.env.local`，填入**测试环境**的数据库连接：",
    "",
    "| 环境变量 | 含义 |",
    "|---|---|",
    ...Object.entries(architecture.database.env_var_names).map(([key, name]) => `| \`${cell(name)}\` | ${cell(key)} |`),
    "",
    "```bash",
    `cd project && ${cell(architecture.package_manager)} run build && ${cell(architecture.package_manager)} run start`,
    "```",
    "",
    "凭据不在本包里，也不在生成代码里 —— 只从环境变量读取。",
    "",
    "## 已实现的接口",
    "",
    implementationMap.implemented.length === 0
      ? "**无**。本次没有任何操作满足生成条件。"
      : [
          "| method | path | 文件 | 来源 Spec | 涉及表 |",
          "|---|---|---|---|---|",
          ...implementationMap.implemented.map(
            (entry) =>
              `| ${cell(entry.method)} | \`${cell(entry.path_template)}\` | \`${cell(entry.file)}\` | \`${cell(entry.spec_refs.database_operation)}\` | ${cell(entry.tables.join(", "))} |`,
          ),
        ].join("\n"),
    "",
    "## 被拒绝生成的操作",
    "",
    implementationMap.refused.length === 0
      ? "无。"
      : [
          "| operation_id | 拒绝原因 |",
          "|---|---|",
          ...implementationMap.refused.map((entry) => `| \`${cell(entry.operation_id)}\` | ${cell(entry.reasons.join("；"))} |`),
        ].join("\n"),
    "",
    "拒绝意味着该形态**没有被实现**，不会返回默认值、假数据或硬编码行。具体应答按路由区分（每条缺口的 impact 列有该操作的准确说明）：",
    "",
    "- 该方法与路径上没有任何已生成形态 → 没有路由，调用方得到 404；",
    "- 同方法同路径上有其它已生成形态 → 请求落入共享路由，在执行任何 SQL 之前返回 501，并附该形态的拒绝理由；",
    "- 同路径只有其它方法有路由 → 应答由框架决定（状态码未在本包验证）。",
    "",
    "**关于 `status`：** `complete` 只表示“生成范围内无阻断缺口”，不是业务验收通过；是否构建、真实请求、活性检查见下文“实际验证结果”，未执行的项就是未执行。",
    "",
    "## 前端",
    "",
    `${implementationMap.frontend.generated ? "已生成。" : "**未生成**。"}${cell(implementationMap.frontend.reason)}`,
    "",
    "## 实际验证结果",
    "",
    "| 检查 | 命令 | 退出码 | 耗时 |",
    "|---|---|---|---|",
    checkRow("依赖安装", validation.build?.install),
    checkRow("类型检查", validation.build?.typecheck),
    checkRow("生产构建", validation.build?.build),
    "",
    `**反向代理静态检查：** ${validation.no_api_proxy?.passed ? "通过（未发现 rewrites / 代理中间件）" : `**失败** —— ${cell(JSON.stringify(validation.no_api_proxy?.findings))}`}`,
    "",
    "### 真实请求",
    "",
    validation.runtime?.server?.started === undefined
      ? "未执行（未启动服务）。"
      : !validation.runtime.server.started
        ? "**服务未能启动**，未执行请求验证。"
        : [
            "| 用例 | URL | HTTP | 响应摘要 |",
            "|---|---|---|---|",
            ...(validation.runtime.requests ?? []).map(
              (request) =>
                `| \`${cell(request.case_id)}\` | \`${cell(request.url)}\` | ${request.status ?? "—"} | ${cell((request.body_text_head ?? request.error ?? "").slice(0, 160))} |`,
            ),
          ].join("\n"),
    "",
    "### 活性检查（改数据 → 响应跟着变）",
    "",
    validation.runtime?.liveness?.performed
      ? [
          `- 探针用例：\`${cell(validation.runtime.liveness.probe_case_id)}\``,
          `- 改动后响应变化：**${validation.runtime.liveness.changed_after_mutation ? "是" : "否"}**`,
          `- 撤销后恢复原值：**${validation.runtime.liveness.restored_after_undo ? "是" : "否"}**`,
          `- 结论：${cell(validation.runtime.liveness.note)}`,
        ].join("\n")
      : `未执行。${cell(validation.runtime?.liveness?.note)}`,
    "",
    "> HTTP 200、build 通过都**不足以**说明后端完成。上面这条活性检查才是「真的在查库」的判据。",
    "",
    "## 缺口与风险",
    "",
    writer.gaps.length === 0
      ? "无。"
      : [
          "| id | 缺什么 | 原因 | 影响 | 责任阶段 | 阻断 |",
          "|---|---|---|---|---|---|",
          ...writer.gaps.map(
            (gap) =>
              `| \`${cell(gap.id)}\` | ${cell(gap.what)} | ${cell(gap.why)} | ${cell(gap.impact)} | ${cell(gap.owner_stage)} | ${gap.blocking ? "**是**" : "否"} |`,
          ),
        ].join("\n"),
    "",
    "## 副作用边界",
    "",
    "- 生成过程只写本包目录；**不修改输入 Spec 包**，也不回写任何 readiness 字段。",
    "- 验证过程只连接命令行/环境变量显式指定的数据库。活性检查做一次可逆改动并立即撤销；",
    "  默认不在生产库执行，需要在授权测试库上运行。",
    "- 生成工程不含反向代理：每个接口都必须自己查库才能回答。",
    "",
  ];
  return `${lines.join("\n")}\n`;
}

export function renderHandoff({ writer, input, implementationMap, architecture, validation }) {
  const lines = [
    "# 代码交接文档 / Code-generator HANDOFF",
    "",
    "## 身份与范围",
    "",
    "| 项 | 值 |",
    "|---|---|",
    `| package_id | \`${cell(writer.packageId)}\` |`,
    `| package_version | ${cell(writer.packageVersion)} |`,
    `| producer | code-generator ${cell(writer.producer.version)} @ ${cell(writer.producer.git_commit ?? "未提交")}${writer.producer.git_worktree_dirty ? "（工作区有未提交改动）" : ""} |`,
    `| 适配器 | \`${cell(architecture.adapter_id)}\` |`,
    `| 架构决定人 | ${cell(architecture.decided_by)} |`,
    "",
    "## 输入（只读）",
    "",
    `- Spec 包：\`${cell(input.identity.package_id)}\` v${cell(input.identity.package_version)}（${cell(input.identity.status)}），读取自 \`${cell(input.identity.read_from)}\`。`,
    "- 文件引用全部校验通过（sha256 与字节数一致）。",
    "- 生成完成后**未修改输入 Spec 包**。",
    "",
    "## 交付文件",
    "",
    "| 相对路径 | 用途 | 字节 |",
    "|---|---|---:|",
    ...writer.files.slice(0, 80).map((file) => `| \`${cell(file.path)}\` | ${cell(file.purpose)} | ${file.bytes} |`),
    writer.files.length > 80 ? `| …… | 其余 ${writer.files.length - 80} 个文件见 manifest.json | |` : "",
    "",
    "## 结果摘要",
    "",
    "| 项 | 值 |",
    "|---|---|",
    `| 已实现接口 | ${implementationMap.implemented.length} |`,
    `| 被拒绝的操作 | ${implementationMap.refused.length} |`,
    `| 前端 | ${implementationMap.frontend.generated ? "已生成" : "**未生成**"} |`,
    `| 构建 | ${validation.build?.build ? (validation.build.build.exit_code === 0 ? "通过" : "**失败**") : "未执行"} |`,
    `| 真实请求验证 | ${validation.runtime?.server?.started ? `${(validation.runtime.requests ?? []).length} 个用例` : "未执行"} |`,
    `| 活性检查 | ${validation.runtime?.liveness?.performed ? (validation.runtime.liveness.changed_after_mutation ? "**通过**" : "**未通过**") : "未执行"} |`,
    "",
    "详细命令、原始退出码与响应摘要见 `DELIVERY.md` 与 `validation/results.json`。",
    "",
    "`status=complete` 仅表示生成范围内无阻断缺口，不是业务验收通过；未执行的验证项（见上表）就是未执行。",
    "",
    "## 退回给上游的缺口",
    "",
    writer.gaps.length === 0
      ? "无。"
      : [
          "| id | 缺什么 | 责任阶段 |",
          "|---|---|---|",
          ...writer.gaps.map((gap) => `| \`${cell(gap.id)}\` | ${cell(gap.what)} | ${cell(gap.owner_stage)} |`),
        ].join("\n"),
    "",
    "缺口写在本包里，不回写输入 Spec。需要补证时由 collector 重新采集、spec-analyzer 产出**新版本** Spec 包，再重新生成。",
    "",
  ];
  return `${lines.filter((line) => line !== "").join("\n")}\n`;
}
