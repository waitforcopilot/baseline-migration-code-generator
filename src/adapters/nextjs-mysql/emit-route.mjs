/**
 * Next.js Route Handler 代码生成（后端）。
 *
 * 迁移来源：ai-website-cloner-baseline/scripts/generate-backend-from-spec.mjs
 *   （HEAD e36e4021058e5ec155d38d3652a90ce066b1a9df）。
 * 迁移方式：保留下列被验证过的语义，适配到本项目的 Spec 形状：
 *   - `replaceNamedSqlParameters`：**原样迁移** —— 引号/转义感知地替换 `:name` 占位符，
 *     不会把字符串字面量里的冒号当成参数。
 *   - `applyRequestTransform` / `requestExpression` / `readColumn`：原样迁移请求侧与
 *     响应侧的 transform 实现（like_contains、epoch_ms_to_mysql_datetime、
 *     mysql_datetime_to_epoch_ms）。
 *   - LIMIT/OFFSET 必须绑定**预先算好的数字**（offset/pageSize），不能把原始查询串
 *     直接交给 mysql2 —— 否则会被当成带引号的字符串而被 MySQL 拒绝（旧代码的真实缺陷注释）。
 *   - 未知 transform / 未解析 slot / 缺映射 → **拒绝生成该操作**，不产出兜底代码。
 * 未迁入：框架 session/actor 绑定、软删除、XLSX 序列化、placeholder 豁免路由、
 *   旧 readiness 回写 —— 这些在本项目没有对应的 Spec 证据来源，宁可不实现也不假装支持。
 * 许可：随旧仓库 MIT 许可一并保留。
 */

export const SUPPORTED_REQUEST_TRANSFORMS = new Set([
  "like_contains",
  "like_prefix",
  "like_suffix",
  "epoch_ms_to_mysql_datetime",
  "iso8601_to_mysql_datetime",
  "boolean_to_bit",
  "comma_list_to_in_list",
  "server_now",
  "page_offset",
]);

export const SUPPORTED_RESPONSE_TRANSFORMS = new Set([
  "identity",
  "snake_case_to_camel_case",
  "mysql_datetime_to_epoch_ms",
]);

/** 原样迁移自旧 generate-backend-from-spec.mjs。 */
export function replaceNamedSqlParameters(sql, replacer) {
  let output = "";
  let quote = null;
  for (let index = 0; index < sql.length;) {
    const character = sql[index];
    if (quote) {
      output += character;
      if (character === "\\" && index + 1 < sql.length) {
        output += sql[index + 1];
        index += 2;
        continue;
      }
      if (character === quote) {
        if (sql[index + 1] === quote) {
          output += sql[index + 1];
          index += 2;
          continue;
        }
        quote = null;
      }
      index += 1;
      continue;
    }
    if (character === "'" || character === '"' || character === "`") {
      quote = character;
      output += character;
      index += 1;
      continue;
    }
    const match = sql.slice(index).match(/^:([A-Za-z_][A-Za-z0-9_]*)/);
    if (match) {
      output += replacer(match[1]);
      index += match[0].length;
      continue;
    }
    output += character;
    index += 1;
  }
  return output;
}

function applyRequestTransform(raw, binding) {
  if (binding.transform === "like_contains") return `\`%\${${raw} ?? ""}%\``;
  if (binding.transform === "like_prefix") return `\`\${${raw} ?? ""}%\``;
  if (binding.transform === "like_suffix") return `\`%\${${raw} ?? ""}\``;
  if (binding.transform === "epoch_ms_to_mysql_datetime") {
    const offsetMinutes = Number(binding.transform_args?.utc_offset_minutes ?? 0);
    return (
      `(() => { const ms = Number(${raw}); if (!Number.isFinite(ms)) return null; ` +
      `const d = new Date(ms + ${offsetMinutes} * 60000); const p = (n: number) => String(n).padStart(2, "0"); ` +
      "return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} " +
      "${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`; })()"
    );
  }
  return raw;
}

function hasDbWallClockOffset(transformArgs) {
  const offset = transformArgs?.db_wall_clock_utc_offset_minutes;
  return (
    transformArgs?.utc_offset_evidence_level !== "NOT_PROVEN" &&
    offset !== null && offset !== undefined && offset !== "" && Number.isFinite(Number(offset))
  );
}

function hasUtcOffset(transformArgs) {
  const offset = transformArgs?.utc_offset_minutes;
  return offset !== null && offset !== undefined && offset !== "" && Number.isFinite(Number(offset));
}

function readColumn(rowExpression, column, transform, transformArgs = null) {
  const raw = `${rowExpression}[${JSON.stringify(column)}]`;
  if (transform === "mysql_datetime_to_epoch_ms") {
    // DB 存的是 Spec 给定 UTC 偏移下的墙上时间；与请求侧 epoch_ms_to_mysql_datetime 方向互逆。
    // 不依赖服务器进程时区；没有偏移的映射在 refusalReasons 中已被拒绝，不会走到这里。
    // second_precision=seconds_as_observed_in_responses：观察到的响应按整秒给出，
    // 而驱动可能交出小数秒（如 .212），所以截断到秒；其它/缺失值不截断。
    const truncate =
      transformArgs?.second_precision === "seconds_as_observed_in_responses" ? `.replace(/\\.\\d+$/, "")` : "";
    return `(${raw} == null ? null : new Date(String(${raw})${truncate}.replace(" ", "T") + "Z").getTime() - ${Number(transformArgs.utc_offset_minutes)} * 60000)`;
  }
  return raw;
}

/**
 * 列表绑定的元素类型：沿用被绑定列的类型。`<col> IN (:ph)` 找列，再用 database-schema 的列声明判断；
 * 整数列 → "integer"（元素必须是规范整数）。没有列声明时，只有观察到的元素全是规范整数才按整数处理。
 * 其它情况返回 null（拒绝，不猜）。
 */
/** 列表参数的元素个数上限默认值：Spec 只观察到长度 2，这是生成器的保守取值，不是目标行为。 */
export const DEFAULT_LIST_MAX_ELEMENTS = 100;

export function listElementType(operation, binding, columnSchema = new Map()) {
  let column = null;
  for (const statement of operation.statements ?? []) {
    const match = new RegExp(`\\b([A-Za-z_][A-Za-z0-9_]*)\\s+IN\\s*\\(\\s*:${binding.placeholder}\\s*\\)`, "i").exec(statement.parameterized_sql ?? "");
    if (match) {
      column = match[1].toLowerCase();
      break;
    }
  }
  if (!column) return null;
  for (const table of operation.allowed_tables ?? []) {
    const declaration = columnSchema.get(`${String(table).toLowerCase()}.${column}`);
    if (declaration) return /^(tinyint|smallint|mediumint|int|integer|bigint)\b/i.test(String(declaration.data_type ?? "")) ? "integer" : null;
  }
  const observed = binding.observed_elements ?? [];
  return observed.length > 0 && observed.every((element) => CANONICAL_INTEGER.test(String(element))) ? "integer" : null;
}

const WRITE_SQL = /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i;
const INSERT_SQL = /^\s*INSERT\s+INTO\b/i;

/**
 * last_insert_id_of_statement：同一操作内后续 INSERT 引用先前 INSERT 生成的自增主键。
 * 只支持：from_statement_order 指向本操作中**更早**且存在的 INSERT；同一操作内所有此类绑定指向同一条主 INSERT
 * （多个主候选不猜）；绑定所在语句存在且也是 INSERT。其余形态拒绝，不编造。
 */
function lastInsertIdRefusals(operation, binding) {
  const reasons = [];
  const label = `last_insert_id_of_statement（占位符 :${binding.placeholder ?? "?"}）`;
  const statements = operation.statements ?? [];
  const from = binding.from_statement_order;
  const at = binding.statement_order;
  if (!Number.isInteger(from)) {
    return [`${label}：缺 from_statement_order，不知道引用哪条 INSERT`];
  }
  if (!Number.isInteger(at)) {
    reasons.push(`${label}：绑定缺 statement_order，无法确认先后顺序`);
  }
  const source = statements.find((statement) => statement.order === from);
  if (!source) {
    reasons.push(`${label}：from_statement_order=${from} 在本操作中不存在`);
  } else if (!INSERT_SQL.test(source.parameterized_sql ?? "")) {
    reasons.push(`${label}：from_statement_order=${from} 指向的语句不是 INSERT（只有 INSERT 才有生成的主键）`);
  }
  if (Number.isInteger(at) && from >= at) {
    reasons.push(`${label}：from_statement_order=${from} 不早于使用它的语句 #${at}（主 INSERT 必须先执行）`);
  }
  const user = statements.find((statement) => statement.order === at);
  if (Number.isInteger(at) && !(user && INSERT_SQL.test(user.parameterized_sql ?? ""))) {
    reasons.push(`${label}：使用该值的语句 #${at} 不存在或不是 INSERT`);
  }
  const mains = new Set(
    (operation.parameter_bindings ?? [])
      .filter((entry) => entry.transform === "last_insert_id_of_statement")
      .map((entry) => entry.from_statement_order),
  );
  if (mains.size > 1) {
    reasons.push(`${label}：同一操作内出现多个主 INSERT 候选（from_statement_order ${[...mains].join(", ")}），不猜哪个是主`);
  }
  return reasons;
}

/** 递归收集对象里所有键名含 statement_order（如 root_statement_order、from_statement_order）的整数值。 */
function referencedStatementOrders(value, skipOwnKey = false, out = new Set()) {
  if (Array.isArray(value)) {
    for (const entry of value) referencedStatementOrders(entry, skipOwnKey, out);
  } else if (value && typeof value === "object") {
    for (const [key, entry] of Object.entries(value)) {
      if (/statement_order/i.test(key) && !(skipOwnKey && key === "statement_order")) {
        if (Number.isInteger(entry)) out.add(entry);
      } else {
        referencedStatementOrders(entry, skipOwnKey, out);
      }
    }
  }
  return out;
}

/**
 * 写操作里可省略执行的"服务端内部读"：角色为 read_after_write 的 SELECT，
 * 且同时满足（任何一条判定不了都不省略，保持原有拒绝）：
 *   (a) result_assembly（根语句、relations 等）不引用它；
 *   (b) response_mappings / response_derived_mappings / pagination 不引用它；
 *   (c) parameter_bindings 里没有任何绑定把它当来源（from_statement_order 等；绑定自身所在语句的 statement_order 不算）。
 * 返回 Map<order, 说明文字>。
 */
export function skippableInternalReads(operation) {
  const result = new Map();
  const statements = operation.statements ?? [];
  const isWriteSql = (statement) => /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(statement.parameterized_sql ?? "");
  if (!statements.some(isWriteSql)) return result;
  const assemblyRefs = referencedStatementOrders(operation.result_assembly ?? {});
  const responseRefs = referencedStatementOrders([operation.response_mappings ?? [], operation.response_derived_mappings ?? [], operation.pagination ?? {}]);
  const bindingRefs = referencedStatementOrders(operation.parameter_bindings ?? [], true);
  for (const statement of statements) {
    if (statement.role !== "read_after_write" || isWriteSql(statement)) continue;
    if (!Number.isInteger(statement.order)) continue;
    if (assemblyRefs.has(statement.order) || responseRefs.has(statement.order) || bindingRefs.has(statement.order)) continue;
    result.set(statement.order, `读语句 #${statement.order}（read_after_write）的结果不进响应（result_assembly 与响应映射未引用）、也不是后续写语句的绑定来源`);
  }
  return result;
}

/** 去掉可省略的内部读语句及其自身绑定后的操作视图；没有可省略项时原样返回。 */
export function withoutInternalReads(operation) {
  const skipped = skippableInternalReads(operation);
  if (skipped.size === 0) return { operation, skipped };
  return {
    operation: {
      ...operation,
      statements: (operation.statements ?? []).filter((statement) => !skipped.has(statement.order)),
      parameter_bindings: (operation.parameter_bindings ?? []).filter((binding) => !skipped.has(binding.statement_order)),
    },
    skipped,
  };
}

/**
 * 检查一个操作是否可以生成。返回拒绝理由列表；空数组表示可生成。
 * @param {object} operation database-operations 里的操作
 * @param {object} [api] 对应的 api-operations 条目（用于二进制响应判断）
 * @param {{ sessionUserHeader?: string | null }} [context] 架构输入声明的会话来源（没有声明就是 null）
 */
export function refusalReasons(rawOperation, api = null, context = {}) {
  // 可证明无关的内部读（read_after_write）先剔除；其余形态照旧判定。
  const { operation } = withoutInternalReads(rawOperation);
  const reasons = [];
  const binary = api?.response?.binary ?? null;
  if (binary && binary.cell_contract?.evidence_level !== "OBSERVED") {
    reasons.push(
      `响应是二进制（${binary.container}），其单元格/列契约未证明：${binary.cell_contract?.reason ?? "无依据"}`,
    );
  }
  if (!operation.completeness?.binding_complete) {
    reasons.push(`Spec 标记该操作绑定不完整：缺 ${operation.completeness?.missing_fields?.join(", ") ?? "未知"}`);
  }
  for (const binding of operation.parameter_bindings ?? []) {
    if (binding.transform && !SUPPORTED_REQUEST_TRANSFORMS.has(binding.transform) && binding.transform !== "last_insert_id_of_statement") {
      reasons.push(`请求侧 transform 未实现：${binding.transform}`);
    }
    if (binding.transform === "boolean_to_bit" && binding.source !== "body") {
      reasons.push(`请求侧 transform 未实现：boolean_to_bit 目前只支持 body 来源（收到 ${binding.source}）`);
    }
    if (binding.transform === "iso8601_to_mysql_datetime" && binding.transform_args?.naive_wall_clock !== true) {
      reasons.push("请求侧 transform 未实现：iso8601_to_mysql_datetime 的带时区形态（仅实现 Spec 观察到的 naive_wall_clock 墙钟原样）");
    }
    if (binding.transform === "comma_list_to_in_list") {
      if (binding.source !== "query") {
        reasons.push(`请求侧 transform 未实现：comma_list_to_in_list 目前只支持 query 来源（收到 ${binding.source}）`);
      } else if (listElementType(operation, binding, context.columnSchema) === null) {
        reasons.push(`请求侧 transform 未实现：comma_list_to_in_list 的元素类型（被绑定列的类型）不是整数，或无法确定列类型`);
      }
      for (const statement of operation.statements ?? []) {
        let count = 0;
        replaceNamedSqlParameters(statement.parameterized_sql ?? "", (name) => {
          if (name === binding.placeholder) count += 1;
          return "?";
        });
        if (count > 1) reasons.push(`请求侧 transform 未实现：列表占位符 :${binding.placeholder} 在同一条语句里出现了 ${count} 次`);
      }
    }
    if (binding.transform === "epoch_ms_to_mysql_datetime" && !hasUtcOffset(binding.transform_args)) {
      reasons.push(`绑定 ${binding.source}:${binding.source_path} 缺 utc_offset_minutes：不得假设服务器进程时区，拒绝生成`);
    }
    if (binding.source === "server" && binding.transform === "last_insert_id_of_statement") {
      reasons.push(...lastInsertIdRefusals(operation, binding));
    } else if (binding.source === "server") {
      if (binding.transform !== "server_now") {
        reasons.push(`参数来源未实现：server（transform ${binding.transform ?? "无"}）`);
      } else if (!hasDbWallClockOffset(binding.transform_args)) {
        reasons.push("server_now 缺 db_wall_clock_utc_offset_minutes（NOT_PROVEN）：不得假设数据库/服务器时区，拒绝生成");
      }
    } else if (binding.source === "session") {
      if (!context.sessionUserHeader) {
        reasons.push(`架构未声明会话来源（session.user_id）：绑定 ${binding.source_path} 需要会话用户，不补默认身份`);
      } else if (!/(^|\.)user\.id$/.test(String(binding.source_path))) {
        reasons.push(`会话属性 ${binding.source_path} 的来源未实现（架构只声明了 user_id）`);
      }
    } else if (!["query", "header", "body"].includes(binding.source) && binding.transform !== "page_offset") {
      reasons.push(`参数来源未实现：${binding.source}`);
    }
  }
  for (const mapping of operation.response_mappings ?? []) {
    if (!SUPPORTED_RESPONSE_TRANSFORMS.has(mapping.transform)) {
      reasons.push(`响应侧 transform 未实现：${mapping.transform}`);
    }
    if (mapping.transform === "mysql_datetime_to_epoch_ms" && !hasUtcOffset(mapping.transform_args)) {
      reasons.push(
        `映射 ${mapping.target_json_path} 缺 utc_offset_minutes：不得假设服务器进程时区，拒绝生成`,
      );
    }
  }
  const statementsList = operation.statements ?? [];
  const isWriteSql = (statement) => /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(statement.parameterized_sql ?? "");
  if (statementsList.some(isWriteSql)) {
    for (const statement of statementsList.filter((entry) => !isWriteSql(entry))) {
      if (statement.role !== "read_before_write_role_unknown") {
        reasons.push(`写操作里读语句 #${statement.order} 的角色 ${statement.role ?? "未知"} 的组装形态未实现`);
      }
    }
  }
  // 只有 INSERT 的操作：INSERT 前的读语句若不是可证明的重名/存在性检查，无法判定"没命中"该继续还是该拒绝，
  // 不猜方向（旧的"没命中→501"对重名检查是反的），拒绝生成。含 UPDATE/DELETE 的操作沿用原守卫。
  const hasInsert = statementsList.some((statement) => /^\s*(INSERT|REPLACE)\b/i.test(statement.parameterized_sql ?? ""));
  const hasUpdateOrDelete = statementsList.some((statement) => /^\s*(UPDATE|DELETE)\b/i.test(statement.parameterized_sql ?? ""));
  if (hasInsert && !hasUpdateOrDelete) {
    for (const statement of statementsList.filter((entry) => !isWriteSql(entry) && entry.role === "read_before_write_role_unknown")) {
      if (!isDuplicateCheckRead(operation, statement) && !isReferenceExistenceRead(operation, statement)) {
        reasons.push(`INSERT 前的读语句 #${statement.order} 的方向判定不了：它不是 WHERE 与 INSERT 绑定同一组参数的重名/存在性检查，"没命中"是继续写还是拒绝 Spec 没有证据`);
      }
    }
  }
  reasons.push(...(statementAppliesPlan(operation)?.problems ?? []));
  if ((operation.ambiguous_parameter_bindings ?? []).length > 0) {
    reasons.push("存在未消解的参数绑定歧义（ambiguous_parameter_bindings）");
  }
  if ((operation.ambiguous_response_mappings ?? []).length > 0) {
    reasons.push("存在未消解的响应映射歧义（ambiguous_response_mappings）");
  }
  return [...new Set(reasons)];
}

/** 把 JSON 字符串字面量安全地变成 TS 变量名片段。 */
function identifier(text) {
  return String(text).replace(/[^A-Za-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "x";
}

/**
 * 一个操作的渲染上下文：把需要"先算、先校验、再进 SQL"的绑定（时间转换、同名多值 query、server_now）
 * 登记到 prelude，保证所有校验都在任何 SQL 之前。
 */
function makeRenderContext(operation, { sessionUserHeader = null } = {}) {
  const bindings = operation.parameter_bindings ?? [];
  // 同名多值 query：同一条语句里同一个 query 参数绑定了不止一次（如时间范围的起止两个 createTime）。
  const arrayCounts = new Map();
  const perStatement = new Map();
  for (const binding of bindings) {
    if (binding.source !== "query") continue;
    const key = `${binding.statement_order ?? "any"}\u0000${binding.source_path}`;
    perStatement.set(key, (perStatement.get(key) ?? 0) + 1);
  }
  for (const [key, count] of perStatement) {
    const path = key.split("\u0000")[1];
    if (count > 1) arrayCounts.set(path, Math.max(arrayCounts.get(path) ?? 0, count));
  }
  return {
    sessionUserHeader,
    arrayCounts,
    precomputed: new Map(),
    validations: [],
    clock: new Map(),
    lists: new Map(),
    uses: { clock: false, naive: false, epoch: false, list: false, nested: false },
    nextId: 0,
    appliesPlan: statementAppliesPlan(operation),
    currentApplies: null,
    statementIndexByOrder: new Map((operation.statements ?? []).map((statement, index) => [statement.order, index])),
  };
}

/**
 * 语句适用条件（Spec 的 applies_when，basis=observed_request_body_array_length）：
 * 语句只在请求体数组长度属于 observed_lengths 时执行；all_observed_lengths 之外的长度 501（NOT_PROVEN，不外推）。
 * 返回 { arrays: Map<array_path, number[]>（全集）, byOrder: Map<order, { name, conditions: [{array_path, observed_lengths}] }>, problems }，
 * 没有任何带 applies_when 的语句时返回 null（此时生成物与旧版逐字节相同）。
 */
export function statementAppliesPlan(operation) {
  const statements = operation.statements ?? [];
  if (!statements.some((statement) => statement.applies_when !== undefined && statement.applies_when !== null)) return null;
  const arrays = new Map();
  const byOrder = new Map();
  const problems = [];
  const isLengths = (value) => Array.isArray(value) && value.length > 0 && value.every((entry) => Number.isInteger(entry) && entry >= 0);
  for (const statement of statements) {
    const applies = statement.applies_when;
    if (applies === undefined || applies === null) continue;
    const label = `语句 #${statement.order} 的 applies_when`;
    if (applies.basis !== "observed_request_body_array_length") {
      problems.push(`${label}：basis ${JSON.stringify(applies.basis)} 未实现`);
      continue;
    }
    if (!Array.isArray(applies.conditions) || applies.conditions.length === 0) {
      problems.push(`${label}：缺 conditions`);
      continue;
    }
    if (!/^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(statement.parameterized_sql ?? "")) {
      problems.push(`${label}：只支持写语句带适用条件（读语句 #${statement.order} 不支持）`);
      continue;
    }
    const conditions = [];
    for (const condition of applies.conditions) {
      const path = condition?.array_path;
      const all = applies.all_observed_lengths?.[path];
      if (typeof path !== "string" || path === "" || !isLengths(condition.observed_lengths) || !isLengths(all)) {
        problems.push(`${label}：条件格式不合法（array_path / observed_lengths / all_observed_lengths）`);
        continue;
      }
      const allSorted = [...new Set(all)].sort((a, b) => a - b);
      if (arrays.has(path) && JSON.stringify(arrays.get(path)) !== JSON.stringify(allSorted)) {
        problems.push(`${label}：数组 ${path} 的 all_observed_lengths 在不同语句间不一致`);
        continue;
      }
      arrays.set(path, allSorted);
      conditions.push({ array_path: path, observed_lengths: [...new Set(condition.observed_lengths)].sort((a, b) => a - b) });
    }
    byOrder.set(statement.order, { name: `applies${statement.order}`, conditions });
  }
  for (const binding of operation.parameter_bindings ?? []) {
    if (binding.transform === "last_insert_id_of_statement" && byOrder.has(binding.from_statement_order)) {
      problems.push(`语句 #${binding.from_statement_order} 带 applies_when 且被后续语句的 last_insert_id 引用：主键来源语句不得是条件语句`);
    }
  }
  return { arrays, byOrder, problems: [...new Set(problems)] };
}

export function appliesLengthVariable(path) {
  return `len_${identifier(path)}`;
}

/** 某 body 路径是否只被条件语句使用：返回 null（无条件，照旧校验）或适用变量名数组（任一适用才校验）。 */
function conditionalOwners(plan, operation, path) {
  const bindings = (operation.parameter_bindings ?? []).filter((binding) => binding.source === "body" && binding.source_path === path);
  const owners = [];
  for (const binding of bindings) {
    if (binding.statement_order === undefined || !plan.byOrder.has(binding.statement_order)) return null;
    owners.push(plan.byOrder.get(binding.statement_order).name);
  }
  return owners.length > 0 ? [...new Set(owners)] : null;
}

function arrayVariable(path) {
  return `q_${identifier(path)}`;
}

/** 绑定的取值表达式。需要校验/先算的绑定返回预先登记好的变量名。 */
function bindingExpression(binding, index, ctx) {
  if (binding.transform === "server_now") {
    const offset = Number(binding.transform_args.db_wall_clock_utc_offset_minutes);
    const name = `serverNow_${offset < 0 ? "m" : ""}${Math.abs(offset)}`;
    if (!ctx.clock.has(name)) ctx.clock.set(name, offset);
    ctx.uses.clock = true;
    return name;
  }
  if (binding.transform === "last_insert_id_of_statement") {
    // 主 INSERT 已在前面执行并取得 insertId（refusalReasons 保证 from 更早且是 INSERT）。
    const writeIndex = ctx.statementIndexByOrder.get(binding.from_statement_order);
    return writeIndex === undefined ? null : `write${writeIndex}.insertId`;
  }
  if (binding.source === "session") {
    return `request.headers.get(${JSON.stringify(ctx.sessionUserHeader)})`;
  }
  const isArray = binding.source === "query" && ctx.arrayCounts.has(binding.source_path);
  const raw = isArray
    ? `${arrayVariable(binding.source_path)}[${index}]`
    : binding.source === "query"
      ? `url.searchParams.get(${JSON.stringify(binding.source_path)})`
      : binding.source === "header"
        ? `request.headers.get(${JSON.stringify(binding.source_path)})`
        : binding.source === "body"
          ? `(${bodyRef(binding.source_path, ctx.uses)} as BindValue)`
          : null;
  if (raw === null) return null;
  if (
    binding.transform === "iso8601_to_mysql_datetime" ||
    binding.transform === "boolean_to_bit" ||
    (binding.transform === "epoch_ms_to_mysql_datetime" && binding.source === "body")
  ) {
    const applies = ctx.currentApplies;
    const key = `${binding.source}:${binding.source_path}:${index}:${binding.transform}:${applies ?? ""}`;
    if (!ctx.precomputed.has(key)) {
      const name = `dt${ctx.nextId++}_${identifier(binding.source_path)}`;
      ctx.precomputed.set(key, name);
      const before = ctx.validations.length;
      if (binding.transform === "boolean_to_bit") {
        ctx.validations.push(
          `    if (typeof ${raw} !== "boolean") {`,
          `      return Response.json({ error: "invalid body field", field: ${JSON.stringify(binding.source_path)}, reason: "expected a boolean" }, { status: 400 });`,
          `    }`,
          `    const ${name} = ${raw} ? 1 : 0;`,
        );
      } else if (binding.transform === "iso8601_to_mysql_datetime") {
        ctx.uses.naive = true;
        ctx.validations.push(
          `    const ${name} = parseNaiveDatetime(${raw});`,
          `    if (${name} === null) {`,
          `      return Response.json({ error: "invalid datetime parameter", parameter: ${JSON.stringify(binding.source_path)}, expected: "YYYY-MM-DD HH:mm:ss" }, { status: 400 });`,
          `    }`,
        );
      } else {
        ctx.uses.epoch = true;
        const offset = Number(binding.transform_args.utc_offset_minutes);
        ctx.validations.push(
          `    const ${name} = epochMsToMysqlDatetime(${raw}, ${offset});`,
          `    if (${name} === null) {`,
          `      return Response.json({ error: "invalid body field", field: ${JSON.stringify(binding.source_path)}, expected: "epoch milliseconds" }, { status: 400 });`,
          `    }`,
        );
      }
      if (applies) {
        // 条件语句的转换/校验只在该语句适用时做（let + if 包裹，其它长度的请求不会因另一行缺失而 400）。
        const block = ctx.validations.splice(before).map((line) => `  ${line}`);
        const first = block.findIndex((line) => new RegExp(`^\\s*const ${name} = `).test(line));
        block[first] = block[first].replace(/^(\s*)const (\w+) = /, "$1$2 = ");
        ctx.validations.push(`    let ${name}: ${binding.transform === "boolean_to_bit" ? "number" : "string"} | null = null;`, `    if (${applies}) {`, ...block, `    }`);
      }
    }
    return ctx.precomputed.get(key);
  }
  return applyRequestTransform(raw, binding);
}

/** 带列表占位记号的 SQL → TS 表达式：固定部分是字符串字面量，列表部分在运行时按元素个数展开成 ?, ?, … */
function sqlLiteral(sql) {
  const parts = sql.split(/@@LIST:([A-Za-z0-9_]+)@@/);
  return parts.map((part, index) => (index % 2 === 0 ? JSON.stringify(part) : `inList(${part}.length)`)).join(" + ");
}

function renderStatement(statement, operation, routeLabel, ctx) {
  ctx.currentApplies = ctx.appliesPlan?.byOrder.get(statement.order)?.name ?? null;
  const args = [];
  const listVars = [];
  let unresolved = null;
  let unresolvedReason = null;
  const all = operation.parameter_bindings ?? [];
  const mine = all.filter((binding) => binding.statement_order === undefined || binding.statement_order === statement.order);
  // 该语句里每个占位符的出现次数（同一个占位符出现多次、且各自有独立绑定时按出现顺序一一对应）。
  const occurrences = new Map();
  replaceNamedSqlParameters(statement.parameterized_sql, (name) => {
    occurrences.set(name, (occurrences.get(name) ?? 0) + 1);
    return "?";
  });
  const seen = new Map();
  const sql = replaceNamedSqlParameters(statement.parameterized_sql, (name) => {
    const occurrence = seen.get(name) ?? 0;
    seen.set(name, occurrence + 1);
    let queue = mine.filter((binding) => binding.placeholder === name);
    if (queue.length === 0) {
      // 旧 Spec 的绑定可能没有逐语句记录：退回按占位符取（旧行为：同名取最后一个）。
      const fallback = all.filter((binding) => binding.placeholder === name);
      queue = fallback.length > 0 ? [fallback[fallback.length - 1]] : [];
    }
    let binding = queue[0];
    let index = 0;
    const arrayed = binding?.source === "query" && ctx.arrayCounts.has(binding.source_path);
    if (arrayed) {
      if (queue.length !== occurrences.get(name)) {
        unresolved = name;
        unresolvedReason = `同名多值 query 参数 ${binding.source_path} 的绑定数（${queue.length}）与占位符 :${name} 在 SQL 中的出现数（${occurrences.get(name)}）不一致`;
        return "?";
      }
      binding = queue[occurrence];
      index = occurrence;
    }
    if (binding?.transform === "comma_list_to_in_list") {
      // 列表参数展开：IN (?, ?, …) 的个数由请求决定，元素已在 SQL 之前校验过。
      const key = `${binding.source}:${binding.source_path}`;
      if (!ctx.lists.has(key)) {
        ctx.lists.set(key, { name: `list_${identifier(binding.source_path)}`, path: binding.source_path, separator: binding.separator ?? "," });
      }
      const list = ctx.lists.get(key);
      ctx.uses.list = true;
      listVars.push(list.name);
      args.push(`...${list.name}`);
      return `@@LIST:${list.name}@@`;
    }
    // LIMIT/OFFSET 必须绑定预先算好的数字，不能把原始查询串交给 mysql2。
    if (binding?.transform === "page_offset") {
      args.push("offset");
      return "?";
    }
    if (binding && /^(pageSize|limit)$/i.test(binding.source_path)) {
      args.push("pageSize");
      return "?";
    }
    const expression = binding ? bindingExpression(binding, index, ctx) : null;
    if (expression === null) {
      unresolved = name;
      return "?";
    }
    args.push(expression);
    return "?";
  });
  return { sql, args, listVars, unresolved, unresolvedReason, label: routeLabel };
}

function responsePlan(operation) {
  const envelope = operation.response_envelope ?? {};
  const all = operation.response_mappings ?? [];
  const rowMappings = all
    .filter((mapping) => /\[\]\./.test(mapping.target_json_path))
    .map((mapping) => [mapping.source_alias ?? mapping.source_column, mapping.target_json_path.split(".").pop(), mapping.transform, mapping.transform_args ?? null]);
  const totalSource = operation.pagination?.total_source ?? null;
  return { dataPath: envelope.data_path ?? null, rowMappings, totalSource };
}

/**
 * 单对象读形态的判定（"按 id 读一行，返回 data 对象"）。
 *
 * 证据强度如实处理：
 *   - `response_envelope.data_path` 此形态下是 null / NOT_PROVEN（Spec 没有证明 data 是数组或 list）；
 *     本函数**不**把它当成已证明，也不据此推断任何形状。
 *   - 允许生成所依据的是 `payload_path/payload_kind` 与 `result_assembly`，
 *     其证据等级必须是 OBSERVED 或 DERIVED（DERIVED = 由观察到的响应样本推出的对象载荷根，
 *     不是直接断言）。NOT_PROVEN / 缺失一律拒绝。
 *   - 只支持 payload_path === "data"（响应信封里的 data 对象）；其他路径的组装形态未实现，拒绝。
 *   - 只允许恰好一条读语句；映射必须是 `<payload_path>.<单层字段>`，且来自根语句。
 * 返回 null 表示不是该形态（交给原有分支）；否则返回 { reasons, fields }。
 */
function objectReadPlan(operation) {
  const envelope = operation.response_envelope ?? {};
  if ((envelope.data_path ?? null) !== null || envelope.payload_kind !== "object") return null;
  const reasons = [];
  const payloadPath = envelope.payload_path;
  if (payloadPath !== "data") {
    reasons.push(`单对象读：payload_path ${JSON.stringify(payloadPath ?? null)} 的组装形态未实现（仅支持 "data"）；不生成兜底响应`);
  }
  const strong = (level) => level === "OBSERVED" || level === "DERIVED";
  if (!strong(envelope.payload_evidence_level)) {
    reasons.push(`单对象读：payload 的证据等级为 ${JSON.stringify(envelope.payload_evidence_level ?? null)}，不足以生成`);
  }
  const assembly = operation.result_assembly ?? {};
  if (assembly.root_kind !== "object" || assembly.root_target_json_path !== payloadPath || !strong(assembly.evidence_level)) {
    reasons.push("单对象读：result_assembly 没有以足够证据把根语句组装为 payload 对象");
  }
  const statements = operation.statements ?? [];
  const rootOrder = assembly.root_statement_order ?? 0;
  if (statements.length !== 1 || statements[0].order !== rootOrder || !/^\s*SELECT\b/i.test(statements[0].parameterized_sql ?? "")) {
    reasons.push("单对象读：要求恰好一条 SELECT 根语句（多语句/写语句的组装形态未实现）");
  }
  const fields = [];
  for (const mapping of operation.response_mappings ?? []) {
    // 保守且一致：与 payload 证据同样处理，任何一条映射证据不足就整体拒绝，而不是悄悄少一个字段。
    if (!strong(mapping.evidence_level)) {
      reasons.push(`单对象读：映射 ${mapping.target_json_path} 的证据等级为 ${JSON.stringify(mapping.evidence_level ?? null)}，不足以生成`);
    }
    const match = String(mapping.target_json_path).match(/^data\.([^.\[\]]+)$/);
    if (!match || mapping.statement_order !== rootOrder) {
      reasons.push(`单对象读：映射目标 ${mapping.target_json_path} 不是根语句到 data.<字段> 的单层映射`);
      continue;
    }
    fields.push([mapping.source_alias ?? mapping.source_column, match[1], mapping.transform, mapping.transform_args ?? null]);
  }
  if (fields.length === 0) reasons.push("单对象读：没有任何 data.<字段> 映射");
  return { reasons: [...new Set(reasons)], fields };
}

/** 顶层逗号切分（尊重引号与括号）。 */
function splitTopLevel(text) {
  const parts = [];
  let depth = 0;
  let quote = null;
  let start = 0;
  for (let index = 0; index < text.length; index += 1) {
    const character = text[index];
    if (quote) {
      if (character === "\\") index += 1;
      else if (character === quote) quote = null;
      continue;
    }
    if (character === "'" || character === '"' || character === "`") quote = character;
    else if (character === "(") depth += 1;
    else if (character === ")") depth -= 1;
    else if (character === "," && depth === 0) {
      parts.push(text.slice(start, index));
      start = index + 1;
    }
  }
  parts.push(text.slice(start));
  return parts.map((part) => part.trim());
}

/** 写语句里 `:占位符` 对应的 表.列（INSERT 的列表/VALUES 位置，UPDATE 的 SET col = :x）。解析不了的占位符不出现在结果里。 */
export function placeholderColumns(sql) {
  const result = new Map();
  const unquote = (name) => name.replace(/`/g, "").trim().toLowerCase();
  const insert = /^\s*INSERT\s+INTO\s+`?(\w+)`?\s*\(([^)]*)\)\s*VALUES\s*\((.*)\)\s*;?\s*$/is.exec(sql);
  if (insert) {
    const columns = splitTopLevel(insert[2]).map(unquote);
    splitTopLevel(insert[3]).forEach((value, index) => {
      const match = /^:([A-Za-z_][A-Za-z0-9_]*)$/.exec(value);
      if (match && columns[index]) result.set(match[1], { table: insert[1].toLowerCase(), column: columns[index] });
    });
    return result;
  }
  const update = /^\s*UPDATE\s+`?(\w+)`?\s+SET\s+(.*?)\s+WHERE\s/is.exec(sql);
  if (update) {
    for (const assignment of splitTopLevel(update[2])) {
      const match = /^`?(\w+)`?\s*=\s*:([A-Za-z_][A-Za-z0-9_]*)$/.exec(assignment);
      if (match) result.set(match[2], { table: update[1].toLowerCase(), column: match[1].toLowerCase() });
    }
  }
  return result;
}

/** WHERE 子句拆成 AND 合取项 [{column, placeholder|null, literal|null}]；含 OR/函数/IN/LIKE 等任何解析不了的形态返回 null。 */
function equalityConjuncts(sql) {
  const where = /\bWHERE\s+(.*?)\s*;?\s*$/is.exec(sql);
  if (!where) return null;
  if (/\b(OR|JOIN|UNION|GROUP\s+BY|HAVING|LIMIT|ORDER\s+BY|SELECT|FOR\s+UPDATE)\b/i.test(where[1])) return null;
  const conjuncts = [];
  for (const part of where[1].replace(/[()]/g, " ").split(/\s+AND\s+/i)) {
    const match = /^\s*`?(\w+)`?\s*=\s*(?::([A-Za-z_][A-Za-z0-9_]*)|(-?\d+))\s*$/.exec(part);
    if (!match) return null;
    conjuncts.push({ column: match[1].toLowerCase(), placeholder: match[2] ?? null, literal: match[3] ?? null });
  }
  return conjuncts;
}

/**
 * 写之前的 SELECT 是否是"重名/存在性检查"：它的 WHERE 只由 `列 = :占位符` / `列 = 数字` 合取项组成，
 * 且至少有一个非 header 来源的占位符正是同操作里 INSERT/UPDATE 把同一个值写进同一列的占位符（同表、同列、同一绑定来源），
 * 其余占位符只能是写语句 WHERE 里本来就有的条件（如 tenant_id）。满足时：采集观察到的是"没命中"后继续写，
 * 所以命中行才是 Spec 没观察的分支。返回 true/false；不满足一律 false（方向判定不了，由调用方决定拒绝或沿用原守卫）。
 */
export function isDuplicateCheckRead(operation, readStatement) {
  const sql = readStatement.parameterized_sql ?? "";
  const select = /^\s*SELECT\s+(.*?)\s+FROM\s+`?(\w+)`?\s+WHERE\s/is.exec(sql);
  if (!select || /[()]/.test(select[1])) return false;
  const conjuncts = equalityConjuncts(sql);
  if (!conjuncts) return false;
  const writes = (operation.statements ?? []).filter((entry) => /^\s*(INSERT|UPDATE)\b/i.test(entry.parameterized_sql ?? ""));
  const sameBinding = (a, b) => a && b && a.source === b.source && a.source_path === b.source_path && (a.transform ?? null) === (b.transform ?? null);
  const bindingOf = (order, placeholder) =>
    (operation.parameter_bindings ?? []).find((binding) => binding.placeholder === placeholder && binding.statement_order === order);
  let anchored = false;
  for (const conjunct of conjuncts) {
    if (conjunct.placeholder === null) continue;
    const readBinding = bindingOf(readStatement.order, conjunct.placeholder);
    let accepted = false;
    for (const write of writes) {
      const target = placeholderColumns(write.parameterized_sql).get(conjunct.placeholder);
      if (target && target.table === select[2].toLowerCase() && target.column === conjunct.column && sameBinding(readBinding, bindingOf(write.order, conjunct.placeholder))) {
        accepted = true;
        // 只有 header 来源的占位符（如租户）不算"同一组数据"，不能单独撑起重名检查的判定。
        if (readBinding.source !== "header") anchored = true;
        break;
      }
      const writeWhere = equalityConjuncts(write.parameterized_sql);
      if (
        writeWhere?.some((entry) => entry.placeholder === conjunct.placeholder && entry.column === conjunct.column) &&
        sameBinding(readBinding, bindingOf(write.order, conjunct.placeholder))
      ) {
        accepted = true;
        break;
      }
    }
    if (!accepted) return false;
  }
  return anchored;
}

/**
 * 写之前的 SELECT 是否是"引用存在性检查"（DERIVED，方向没有被 Spec 证明）：读的表不是本操作写的任何表，
 * WHERE 只由 `列 = :占位符` / `列 = 数字` 合取项组成，且至少有一个非 header 来源的占位符，其值正是 INSERT/UPDATE 写进某列的同一个绑定
 * （例如字典数据新增前先读“字典类型是否存在”：WHERE type = :body_dictType，INSERT 把 :body_dictType 写进 dict_type 列）。
 * 采集观察到的是“读完之后继续写”；没命中的分支没有观察，所以生成代码是：命中才继续，没命中返回 501（NOT_PROVEN）且不写。
 * 这条判断只覆盖“引用的父对象必须存在”这一种读法；若它其实是别表上的重名检查（命中就拒绝），方向会反——生成物里的缺口写明这一点。
 * 返回 true/false；不满足一律 false。
 */
export function isReferenceExistenceRead(operation, readStatement) {
  const sql = readStatement.parameterized_sql ?? "";
  const select = /^\s*SELECT\s+(.*?)\s+FROM\s+`?(\w+)`?\s+WHERE\s/is.exec(sql);
  if (!select || /[()]/.test(select[1])) return false;
  const conjuncts = equalityConjuncts(sql);
  if (!conjuncts) return false;
  const writes = (operation.statements ?? []).filter((entry) => /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(entry.parameterized_sql ?? ""));
  const writtenTables = new Set(writes.map((write) => /^\s*(?:INSERT\s+INTO|REPLACE\s+INTO|UPDATE|DELETE\s+FROM)\s+`?(\w+)`?/i.exec(write.parameterized_sql ?? "")?.[1]?.toLowerCase()).filter(Boolean));
  if (writtenTables.has(select[2].toLowerCase())) return false;
  const sameBinding = (a, b) => a && b && a.source === b.source && a.source_path === b.source_path && (a.transform ?? null) === (b.transform ?? null);
  const bindingOf = (order, placeholder) =>
    (operation.parameter_bindings ?? []).find((binding) => binding.placeholder === placeholder && binding.statement_order === order);
  let anchored = false;
  for (const conjunct of conjuncts) {
    if (conjunct.placeholder === null) continue;
    const readBinding = bindingOf(readStatement.order, conjunct.placeholder);
    if (!readBinding) return false;
    const stored = writes.some((write) => {
      const target = placeholderColumns(write.parameterized_sql).get(conjunct.placeholder);
      return target && sameBinding(readBinding, bindingOf(write.order, conjunct.placeholder));
    });
    if (readBinding.source === "header") continue;
    if (!stored) return false;
    anchored = true;
  }
  return anchored;
}

/**
 * UPDATE 操作里的重名检查：若检查 SELECT 的选择列表含 id 列，且该操作的 UPDATE 以 `id = :x` 定位、:x 来自请求体，
 * 则命中行里 id 等于请求自己那一行的不算重复。返回 {column, expression} 或 null（不满足即保持原守卫）。
 */
function duplicateSelfExclusion(operation, readStatement, uses) {
  const select = /^\s*SELECT\s+(.*?)\s+FROM\s/is.exec(readStatement.parameterized_sql ?? "");
  if (!select) return null;
  const selected = splitTopLevel(select[1]).map((item) => item.replace(/`/g, "").trim().toLowerCase());
  if (!selected.includes("id")) return null;
  const update = (operation.statements ?? []).find((entry) => /^\s*UPDATE\b/i.test(entry.parameterized_sql ?? ""));
  if (!update) return null;
  const idConjunct = equalityConjuncts(update.parameterized_sql)?.find((entry) => entry.column === "id" && entry.placeholder);
  if (!idConjunct) return null;
  const binding = (operation.parameter_bindings ?? []).find(
    (entry) => entry.placeholder === idConjunct.placeholder && entry.statement_order === update.order,
  );
  if (!binding || binding.source !== "body" || !binding.source_path || binding.transform) return null;
  return { column: "id", expression: bodyRef(binding.source_path, uses) };
}

/**
 * 每个 body 字段对应的列信息（来自写语句 + database-schema 的列声明）。
 * columnSchema: Map<"table.column", { data_type, not_null }>。
 * 返回 Map<path, { column, length|null, nullable, checked }>：
 *   length —— varchar/char(n) 的 n；checked —— 能确定"不需要长度校验"或已有长度（用于缺口披露 unchecked）。
 */
export function bodyFieldPlan(operation, columnSchema = new Map()) {
  const bodyBindings = (operation.parameter_bindings ?? []).filter((binding) => binding.source === "body");
  const plan = new Map();
  for (const binding of bodyBindings) {
    if (!plan.has(binding.source_path)) plan.set(binding.source_path, { columns: [] });
  }
  for (const statement of operation.statements ?? []) {
    const mapping = placeholderColumns(statement.parameterized_sql ?? "");
    for (const binding of bodyBindings) {
      const target = mapping.get(binding.placeholder);
      if (target) plan.get(binding.source_path).columns.push(target);
    }
  }
  const result = new Map();
  for (const [path, { columns }] of plan) {
    const declarations = columns.map(({ table, column }) => columnSchema.get(`${table}.${column}`) ?? null);
    const lengths = declarations
      .map((declaration) => /^(?:var)?char\((\d+)\)$/i.exec(String(declaration?.data_type ?? "").trim()))
      .filter(Boolean)
      .map((match) => Number(match[1]));
    const textLike = declarations.some((declaration) => /char|text|blob|binary/i.test(String(declaration?.data_type ?? "")));
    const resolved = columns.length > 0 && declarations.every(Boolean);
    result.set(path, {
      columns,
      length: lengths.length > 0 ? Math.min(...lengths) : null,
      // 只有所有目标列都已知且都声明 NOT NULL=false 才允许 null
      nullable: resolved && declarations.every((declaration) => declaration.not_null === false),
      // 写入某列但列声明取不到，或是文本列却取不到长度 → 长度未校验（只出现在 WHERE 里的字段不入库，不算）
      lengthUnchecked: columns.length > 0 && (!resolved || (textLike && lengths.length === 0)),
    });
  }
  return result;
}

/** 规范整数：无前导零、无 "+"、无 "-0"。观察值判定与请求校验共用本模式。 */
const CANONICAL_INTEGER = /^(0|-?[1-9]\d*)$/;

/**
 * 每个被守卫的 header 的规则。Spec 里该 header 的**全部**观察值都是整数形态时 integerLike=true。
 * generate-run 的缺口说明与路由生成共用本函数，保证说明与代码一致。
 */
export function headerGuardRules(operation) {
  const bindings = (operation.parameter_bindings ?? []).filter((entry) => entry.source === "header");
  return [...new Set(bindings.map((entry) => entry.source_path))].map((name) => {
    const observed = bindings.filter((entry) => entry.source_path === name).map((entry) => entry.value);
    const integerLike = observed.length > 0 && observed.every((value) => value !== null && typeof value !== "object" && CANONICAL_INTEGER.test(String(value)));
    return { name, integerLike };
  });
}

const CANONICAL_INTEGER_SOURCE = CANONICAL_INTEGER.toString();

const HELPERS = {
  nested: `// 取嵌套请求体字段（Spec 的展平路径已拆成段；数字段是数组下标）。沿途缺失或类型不符返回 undefined。
function bodyAt(root: unknown, segments: (string | number)[]): any {
  let current: unknown = root;
  for (const segment of segments) {
    if (typeof segment === "number") {
      if (!Array.isArray(current)) return undefined;
      current = current[segment];
    } else {
      if (current === null || typeof current !== "object" || Array.isArray(current)) return undefined;
      current = (current as Record<string, unknown>)[segment];
    }
  }
  return current;
}
`,
  clock: `// 把时刻格式化成数据库墙钟字面量（UTC + offsetMinutes）。毫秒不足三位时去掉尾随 0、整秒不带小数，
// 与采集到的 SQL 字面量同形；小数秒交给 MySQL 按列精度处理，这里不自行舍入。
function formatMysqlWallClock(epochMs: number, offsetMinutes: number): string {
  const d = new Date(epochMs + offsetMinutes * 60000);
  const p = (n: number, width = 2) => String(n).padStart(width, "0");
  const ms = d.getUTCMilliseconds();
  const fraction = ms === 0 ? "" : \`.\${p(ms, 3).replace(/0+$/, "")}\`;
  return \`\${d.getUTCFullYear()}-\${p(d.getUTCMonth() + 1)}-\${p(d.getUTCDate())} \${p(d.getUTCHours())}:\${p(d.getUTCMinutes())}:\${p(d.getUTCSeconds())}\${fraction}\`;
}
`,
  naive: `// 严格解析 "YYYY-MM-DD HH:mm:ss"（不带时区的墙钟，原样交给数据库）；日历上不存在的时间返回 null。
function parseNaiveDatetime(raw: string | null): string | null {
  const match = /^(\\d{4})-(\\d{2})-(\\d{2}) (\\d{2}):(\\d{2}):(\\d{2})$/.exec(raw ?? "");
  if (!match) return null;
  const [year, month, day, hour, minute, second] = match.slice(1).map(Number);
  const t = new Date(Date.UTC(year, month - 1, day, hour, minute, second));
  if (
    t.getUTCFullYear() !== year || t.getUTCMonth() !== month - 1 || t.getUTCDate() !== day ||
    t.getUTCHours() !== hour || t.getUTCMinutes() !== minute || t.getUTCSeconds() !== second
  ) {
    return null;
  }
  return raw;
}
`,
  list: `// 逗号分隔的列表参数 → 元素数组。元素按分隔符拆开并去首尾空白；每个元素必须是规范整数（沿用被绑定列的类型）、
// 不重复、个数不超过上限。其它情况返回 error（调用方 400，SQL 之前）。Spec 只观察到长度 2，失败路径没有观察。
function parseIntegerList(values: string[], separator: string, max: number): { values: string[] } | { error: string } {
  if (values.length !== 1) return { error: values.length === 0 ? "parameter is missing" : "parameter must appear exactly once" };
  if (values[0].trim() === "") return { error: "list is empty" };
  const items = values[0].split(separator).map((item) => item.trim());
  if (items.some((item) => item === "")) return { error: "list has an empty element" };
  if (!items.every((item) => ${CANONICAL_INTEGER_SOURCE}.test(item) && Number.isSafeInteger(Number(item)))) return { error: "list elements must be canonical integers" };
  if (new Set(items).size !== items.length) return { error: "list has duplicate elements" };
  if (items.length > max) return { error: \`list has more than \${max} elements\` };
  return { values: items };
}

function inList(count: number): string {
  return Array.from({ length: count }, () => "?").join(", ");
}
`,
  epoch: `// 请求体里的毫秒时间戳 → 数据库墙钟字面量。必须是有限的安全整数（数字，或十进制整数字符串），
// 且按 Spec 偏移换算后的墙钟落在 MySQL DATETIME 可表示范围（1000-01-01 00:00:00 ~ 9999-12-31 23:59:59）内；
// 其它形态返回 null（调用方 400，SQL 之前）。
function epochMsToMysqlDatetime(value: unknown, offsetMinutes: number): string | null {
  const ms =
    typeof value === "number" ? value : typeof value === "string" && /^-?\\d+$/.test(value) ? Number(value) : Number.NaN;
  if (!Number.isSafeInteger(ms)) return null;
  const wall = ms + offsetMinutes * 60000;
  // 上界留出 .499：列没有小数秒时 MySQL 会把 ≥ .5 的毫秒进位，9999-12-31 23:59:59.5 进位后超出范围。
  if (wall < Date.UTC(1000, 0, 1) || wall > Date.UTC(9999, 11, 31, 23, 59, 59, 499)) return null;
  return formatMysqlWallClock(ms, offsetMinutes);
}
`,
};

/**
 * 请求体字段的取值表达式。Spec 的 body 路径是点号/下标展平记法（如 demo03courses[0].name、demo03grade.name），
 * 对应嵌套 JSON；单段路径（不含 . 和 [）保持原来的 body["x"] 形态不变。
 * 嵌套路径沿途缺失/类型不符一律得到 undefined，由调用方的"缺字段 400"处理。
 */
export function bodyRef(path, uses) {
  if (!/[.\[]/.test(path)) return `body[${JSON.stringify(path)}]`;
  const segments = [];
  for (const part of String(path).split(".")) {
    const match = /^([^\[\]]*)((?:\[\d+\])*)$/.exec(part);
    if (!match) return `body[${JSON.stringify(path)}]`;
    if (match[1] !== "") segments.push(match[1]);
    for (const index of match[2].matchAll(/\[(\d+)\]/g)) segments.push(Number(index[1]));
  }
  uses.nested = true;
  return `bodyAt(body, ${JSON.stringify(segments)})`;
}

function helperSource(uses) {
  // epoch 依赖 formatMysqlWallClock，所以 clock 的格式化函数在 epoch/clock 任一用到时都要有。
  const parts = [];
  if (uses.clock || uses.epoch) parts.push(HELPERS.clock);
  if (uses.naive) parts.push(HELPERS.naive);
  if (uses.epoch) parts.push(HELPERS.epoch);
  if (uses.list) parts.push(HELPERS.list);
  if (uses.nested) parts.push(HELPERS.nested);
  return parts.length > 0 ? `\n${parts.join("\n")}` : "";
}

/**
 * 缺失行时的响应 Spec 没有观察（behavior_limits.no_absence_response_observed，NOT_PROVEN）。
 * 不编造"对象不存在"的业务体：返回 501 + 明确的"契约未观察"，与未观察请求形态的处理一致。
 */
function pushAbsenceCheck(lines, rowsVariable, listVariable = null, inTransaction = false) {
  const [open, close] = inTransaction ? ["new Rollback(Response.json(", "))"] : ["Response.json(", ")"];
  lines.push(`    if (${rowsVariable}.length === 0) {`);
  lines.push(`      return ${open}`);
  lines.push(`        { error: "absence response not observed", evidence_level: "NOT_PROVEN", reason: "the Spec has no observation of the response when no row matches" },`);
  lines.push(`        { status: 501 },`);
  lines.push(`      ${close};`);
  lines.push(`    }`);
  if (listVariable) {
    // 列表参数：只有请求里的每个元素都对应到一行才继续。部分存在（部分不存在/已删）时目标行为没有观察，
    // 不做部分写：同样 501，且不执行写语句。
    lines.push(`    if (${rowsVariable}.length !== ${listVariable}.length) {`);
    lines.push(`      return ${open}`);
    lines.push(`        { error: "absence response not observed", evidence_level: "NOT_PROVEN", reason: "only some of the requested rows match; the Spec has no observation of partial matches, so nothing is written" },`);
    lines.push(`        { status: 501 },`);
    lines.push(`      ${close};`);
    lines.push(`    }`);
  }
}

/**
 * 重名/存在性检查（isDuplicateCheckRead）：采集观察到的是"没命中"后继续写；命中行的响应没有观察，
 * 不编造业务体：501 + 契约未观察，且不执行写语句。
 * inTransaction：路由在 withTransaction 里时，501 以 Rollback 返回，由 withTransaction 先回滚、再释放连接。
 */
function pushDuplicateCheck(lines, rowsVariable, inTransaction = false, selfExclusion = null) {
  const [open, close] = inTransaction ? ["new Rollback(Response.json(", "))"] : ["Response.json(", ")"];
  if (selfExclusion) {
    lines.push(`    // 命中行就是被修改的行自身不算重复（DERIVED：Run-134 观察到编码不变的修改成功；结果集不可见，行为仍未在重复分支上观察）。`);
    lines.push(`    if (${rowsVariable}.filter((row) => String(row[${JSON.stringify(selfExclusion.column)}]) !== String(${selfExclusion.expression})).length > 0) {`);
  } else {
    lines.push(`    if (${rowsVariable}.length > 0) {`);
  }
  lines.push(`      return ${open}`);
  lines.push(`        { error: "duplicate response not observed", evidence_level: "NOT_PROVEN", reason: "the Spec observed this pre-write check matching no row; it has no observation of the response when a row matches" },`);
  lines.push(`        { status: 501 },`);
  lines.push(`      ${close};`);
  lines.push(`    }`);
}

/**
 * 生成一个 Route Handler 文件。
 * @returns {{ source: string, refused: Array }}
 */
export function isNestedConstantPath(key) {
  return key.includes(".") || key.includes("[");
}

export function emitRouteFile({ method, operations, apiById, refusedOperations = [], session = null, columnSchema = new Map(), listMaxElements = DEFAULT_LIST_MAX_ELEMENTS }) {
  const bodies = [];
  const refused = [];
  const sessionUserHeader = session?.user_id?.source === "request_header" ? session.user_id.header : null;
  const uses = { clock: false, naive: false, epoch: false, list: false, nested: false };
  let usesTransaction = false;

  for (const rawOperation of operations) {
    const reasons = refusalReasons(rawOperation, apiById.get(rawOperation.operation_id), { sessionUserHeader, columnSchema });
    if (reasons.length > 0) {
      refused.push({ operation_id: rawOperation.operation_id, reasons });
      continue;
    }
    const { operation, skipped: skippedReads } = withoutInternalReads(rawOperation);
    const api = apiById.get(operation.operation_id);
    const routeLabel = `${method} ${api?.path_template ?? ""} (${operation.operation_id})`;
    const ctx = makeRenderContext(operation, { sessionUserHeader });
    const statements = operation.statements ?? [];
    const lines = [];
    for (const [order, why] of skippedReads) {
      lines.push(`    // 跳过 statement_order ${order}：${why}。生成器不执行该读语句；其在目标系统中的读副作用 NOT_PROVEN。`);
    }

    const pageBinding = (operation.parameter_bindings ?? []).find((binding) => binding.transform === "page_offset");
    const sizeBinding = (operation.parameter_bindings ?? []).find((binding) => /^(pageSize|limit)$/i.test(binding.source_path));
    if (pageBinding && sizeBinding) {
      const base = Number(pageBinding.transform_args?.page_base);
      lines.push(`    const pageSize = Number(url.searchParams.get(${JSON.stringify(sizeBinding.source_path)}) ?? 0);`);
      lines.push(`    const page = Number(url.searchParams.get(${JSON.stringify(pageBinding.source_path)}) ?? ${base});`);
      lines.push(`    if (!Number.isInteger(pageSize) || pageSize < 0 || !Number.isInteger(page)) {`);
      lines.push(`      return Response.json({ error: "invalid pagination parameters" }, { status: 400 });`);
      lines.push(`    }`);
      // page_base 取自 Spec，证据等级按 Spec 如实记录（不是生成器的猜测，也不一定是直接观察）。
      const evidence = String(operation.pagination?.page_base_evidence_level ?? "未给出");
      const basis = String(operation.pagination?.page_base_basis ?? "未给出").replace(/\s+/g, " ");
      lines.push(`    // page_base=${base}：Spec 证据等级 ${evidence}；依据：${basis}`);
      lines.push(`    const offset = (page - ${base}) * pageSize;`);
    }

    // 写操作的参数来自请求体，必须先读出来。只有真的有 body 绑定时才读 ——
    // 不给 GET 路由凭空加一次 request.json()。
    const needsBody = (operation.parameter_bindings ?? []).some((binding) => binding.source === "body");
    if (needsBody) {
      lines.push(`    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;`);
      lines.push(`    if (body === null || typeof body !== "object") {`);
      lines.push(`      return Response.json({ error: "request body must be a JSON object" }, { status: 400 });`);
      lines.push(`    }`);
    }

    const objectRead = objectReadPlan(operation);
    if (objectRead && objectRead.reasons.length > 0) {
      refused.push({ operation_id: operation.operation_id, reasons: objectRead.reasons });
      continue;
    }
    // header 绑定（所有形态共用）：Spec 只说明 header 值被观察到（header / 会话派生 / 常量 无法区分），
    // 所以按请求头取值，绝不当成常量；缺失时在执行任何 SQL 之前返回 400，
    // 而不是把 NULL 绑进 WHERE 后得到看似正常的成功信封（"没有这行/total:0"）。
    const guardRules = headerGuardRules(operation);
    if ((operation.parameter_bindings ?? []).some((binding) => binding.source === "session") && !guardRules.some((rule) => rule.name === sessionUserHeader)) {
      // 会话用户来自架构声明的请求头：Spec 对会话值没有可用观察值，所以只用缺失/空/多值/可见 ASCII 规则。
      guardRules.push({ name: sessionUserHeader, integerLike: false, visibleAscii: true });
    }
    for (const { name: headerName, integerLike, visibleAscii } of guardRules) {
      // 缺失、空、全空白（含 U+00A0/U+2007/U+FEFF/零宽字符）一律视为缺失；含逗号视为多值
      // （Fetch 的 Headers#get 会把同名多个 header 拼成 "1, 2"）。
      // 若 Spec 里该 header 的**全部**观察值都是规范整数形态，再要求请求值整串是规范整数 ——
      // 否则 `1abc`、`01` 会被 bigint 列悄悄转成 1。会话头没有可用观察值，改为只允许可见 ASCII：
      // HTTP 头在 Node 里按 latin1 解码，UTF-8 的 NBSP（C2 A0）会变成 "Â "，不是空白也不该写进 creator/updater。
      // 守卫判断的是**送进 SQL 的那个原值**，不做 trim。这只是形态校验，不证明头值就是正确的租户/用户。
      const variable = "headerValue";
      const conditions = [`${variable}.replace(/[\\s\\u00a0\\u2007\\ufeff\\u200b-\\u200d\\u2060]/g, "") === ""`, `${variable}.includes(",")`];
      if (integerLike) conditions.push(`!${CANONICAL_INTEGER.toString()}.test(${variable})`);
      if (visibleAscii) conditions.push(`!/^[\\x21-\\x7e]+$/.test(${variable})`);
      const reason = integerLike
        ? "header is missing, empty, multi-valued or not integer-like"
        : visibleAscii
          ? "header is missing, empty, multi-valued or not visible ASCII"
          : "header is missing, empty or multi-valued";
      lines.push(`    {`);
      lines.push(`      const ${variable} = request.headers.get(${JSON.stringify(headerName)}) ?? "";`);
      lines.push(`      if (${conditions.join(" || ")}) {`);
      lines.push(`        return Response.json({ error: "missing required header", header: ${JSON.stringify(headerName)}, reason: ${JSON.stringify(reason)} }, { status: 400 });`);
      lines.push(`      }`);
      lines.push(`    }`);
    }

    const readIndexByOrder = new Map();
    const writeIndexByOrder = new Map();
    const renderedStatements = statements.map((statement, index) => ({
      statement,
      index,
      rendered: renderStatement(statement, operation, routeLabel, ctx),
    }));
    for (const { rendered } of renderedStatements) {
      if (rendered.unresolved) {
        refused.push({
          operation_id: operation.operation_id,
          reasons: [rendered.unresolvedReason ?? `SQL 里的占位符 :${rendered.unresolved} 在 Spec 的 parameter_bindings 中没有对应绑定`],
        });
      }
    }
    if (refused.some((entry) => entry.operation_id === operation.operation_id)) continue;

    // ---- 所有校验与"先算"的值都在任何 SQL 之前 ----
    const appliesPlan = ctx.appliesPlan;
    if (appliesPlan) {
      // 语句适用条件：先取各数组长度；全集之外 501（NOT_PROVEN，不外推，不执行任何 SQL）。
      for (const [path, all] of appliesPlan.arrays) {
        const access = bodyRef(path, ctx.uses);
        const variable = appliesLengthVariable(path);
        lines.push(`    // ${path}：Spec 观察到的数组长度 ${JSON.stringify(all)}；其它长度 NOT_PROVEN（501），不外推。`);
        lines.push(`    if (!Array.isArray(${access})) {`);
        lines.push(`      return Response.json({ error: "invalid body field", field: ${JSON.stringify(path)}, reason: "expected an array" }, { status: 400 });`);
        lines.push(`    }`);
        lines.push(`    const ${variable} = (${access} as unknown[]).length;`);
        lines.push(`    if (![${all.join(", ")}].includes(${variable})) {`);
        lines.push(
          `      return Response.json({ error: "unobserved array length", evidence_level: "NOT_PROVEN", reason: ${JSON.stringify(`request body array ${path} was observed with lengths ${JSON.stringify(all)} only`)} + \`; got \${${variable}}\` }, { status: 501 });`,
        );
        lines.push(`    }`);
      }
      for (const [order, entry] of appliesPlan.byOrder) {
        const expression = entry.conditions
          .map((condition) => `[${condition.observed_lengths.join(", ")}].includes(${appliesLengthVariable(condition.array_path)})`)
          .join(" && ");
        lines.push(`    // 语句 #${order} 只在 ${entry.conditions.map((condition) => `${condition.array_path} 长度 ∈ ${JSON.stringify(condition.observed_lengths)}`).join(" 且 ")} 时执行。`);
        lines.push(`    const ${entry.name} = ${expression};`);
      }
    }
    const fieldPlan = bodyFieldPlan(operation, columnSchema);
    for (const [path, info] of fieldPlan) {
      const access = bodyRef(path, ctx.uses);
      const owners = appliesPlan ? conditionalOwners(appliesPlan, operation, path) : null;
      const fieldStart = lines.length;
      lines.push(`    if (${access} === undefined) {`);
      lines.push(`      return Response.json({ error: "missing body field", field: ${JSON.stringify(path)} }, { status: 400 });`);
      lines.push(`    }`);
      // 期望标量：数组/对象不得让驱动收成 JSON 文本入库。null 只有在目标列确认可空时才放行。
      const scalar = `typeof ${access} !== "string" && typeof ${access} !== "number" && typeof ${access} !== "boolean"`;
      lines.push(`    if (${scalar}${info.nullable ? ` && ${access} !== null` : ""}) {`);
      lines.push(`      return Response.json({ error: "invalid body field", field: ${JSON.stringify(path)}, reason: "expected a scalar (string, number or boolean)" }, { status: 400 });`);
      lines.push(`    }`);
      if (info.length !== null) {
        lines.push(`    if (typeof ${access} === "string" && [...${access}].length > ${info.length}) {`);
        lines.push(`      return Response.json({ error: "invalid body field", field: ${JSON.stringify(path)}, reason: ${JSON.stringify(`exceeds column length ${info.length}`)} }, { status: 400 });`);
        lines.push(`    }`);
      }
      if (owners) {
        // 只被条件语句使用的字段：仅在所属语句适用时才做必填/类型校验。
        const block = lines.splice(fieldStart).map((line) => `  ${line}`);
        lines.push(`    if (${owners.join(" || ")}) {`, ...block, `    }`);
      }
    }
    for (const [path, count] of ctx.arrayCounts) {
      const variable = arrayVariable(path);
      lines.push(`    const ${variable} = url.searchParams.getAll(${JSON.stringify(path)});`);
      lines.push(`    if (${variable}.length !== ${count}) {`);
      lines.push(
        `      return Response.json({ error: "unsupported request shape", reason: ${JSON.stringify(`query parameter ${path} was observed with exactly ${count} values`)} + \`; got \${${variable}.length}\` }, { status: 501 });`,
      );
      lines.push(`    }`);
    }
    for (const list of ctx.lists.values()) {
      // 列表参数在任何 SQL 之前校验：缺失/空/空元素/非规范整数/重复/超上限 → 400。
      lines.push(`    const ${list.name}Parsed = parseIntegerList(url.searchParams.getAll(${JSON.stringify(list.path)}), ${JSON.stringify(list.separator)}, ${listMaxElements});`);
      lines.push(`    if ("error" in ${list.name}Parsed) {`);
      lines.push(`      return Response.json({ error: "invalid list parameter", parameter: ${JSON.stringify(list.path)}, reason: ${list.name}Parsed.error }, { status: 400 });`);
      lines.push(`    }`);
      lines.push(`    const ${list.name} = ${list.name}Parsed.values;`);
    }
    lines.push(...ctx.validations);
    for (const [name, offset] of ctx.clock) {
      // 同一请求内所有 server_now 占位符用同一个时刻。
      lines.push(`    const ${name} = formatMysqlWallClock(now().getTime(), ${offset});`);
    }
    uses.clock ||= ctx.uses.clock;
    uses.naive ||= ctx.uses.naive;
    uses.epoch ||= ctx.uses.epoch;
    uses.list ||= ctx.uses.list;
    uses.nested ||= ctx.uses.nested;

    const hasWrite = statements.some((statement) => /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(statement.parameterized_sql));
    // Spec 标 single_transaction 的写操作：本次命中的全部语句（写前读、条件语句、使用 insertId 的后续语句）
    // 在同一连接的同一事务里执行。autocommit_each_statement 与没有 transaction 字段的操作保持逐条自动提交。
    const inTransaction = hasWrite && operation.transaction?.mode === "single_transaction";
    const transactionStart = lines.length;
    const connArg = inTransaction ? [`      conn,`] : [];
    // 结束一个操作的函数体：事务操作把语句与响应整体放进 withTransaction（成功 commit，抛错 rollback，501 以 Rollback 返回）。
    const wrapTransaction = () => {
      if (!inTransaction) return;
      usesTransaction = true;
      const block = lines.splice(transactionStart).map((line) => `  ${line}`);
      lines.push(`    // 事务：Spec transaction.mode=single_transaction（${operation.transaction.evidence_level ?? "未给出"}）。同一连接、同一事务；成功 commit，抛错 rollback；`);
      lines.push(`    // 语句中途失败时的回滚行为在目标系统中未观察（NOT_PROVEN）。`);
      lines.push(`    return await withTransaction(async (conn) => {`, ...block, `    });`);
    };
    for (const { statement, index, rendered } of renderedStatements) {
      const isWrite = /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(statement.parameterized_sql);
      if (isWrite) {
        const guard = appliesPlan?.byOrder.get(statement.order)?.name ?? null;
        const pad = guard ? "  " : "";
        if (guard) lines.push(`    if (${guard}) {`);
        lines.push(`${pad}    ${guard ? "await" : "const write" + index + " = await"} runWrite(`);
        lines.push(`${pad}      ${sqlLiteral(rendered.sql)},`);
        lines.push(`${pad}      [${rendered.args.join(", ")}],`);
        lines.push(`${pad}      ${JSON.stringify(routeLabel)},`);
        for (const arg of connArg) lines.push(`${pad}${arg}`);
        lines.push(`${pad}    );`);
        if (guard) lines.push(`    }`);
        writeIndexByOrder.set(statement.order, index);
      } else {
        lines.push(`    const rows${index} = await runQuery(`);
        lines.push(`      ${sqlLiteral(rendered.sql)},`);
        lines.push(`      [${rendered.args.join(", ")}],`);
        lines.push(`      ${JSON.stringify(routeLabel)},`);
        for (const arg of connArg) lines.push(arg);
        lines.push(`    );`);
        readIndexByOrder.set(statement.order, index);
        if (hasWrite) {
          // 写之前的 SELECT（角色未证明）没有返回行时不执行写语句，也不假装成功。
          if (isDuplicateCheckRead(operation, statement)) pushDuplicateCheck(lines, `rows${index}`, inTransaction, duplicateSelfExclusion(operation, statement, uses));
          else pushAbsenceCheck(lines, `rows${index}`, rendered.listVars[0] ?? null, inTransaction);
        }
      }
    }

    const { dataPath, rowMappings, totalSource } = responsePlan(operation);
    // 被证明的 insert_generated_key：响应 data 就是这条 INSERT 生成的主键。
    const generatedKey = (operation.response_derived_mappings ?? []).find(
      (mapping) => mapping.source === "insert_generated_key" && mapping.evidence_level === "OBSERVED",
    );
    const rootOrder = operation.result_assembly?.root_statement_order ?? 0;
    const rootRows = `rows${readIndexByOrder.get(rootOrder) ?? 0}`;

    if (objectRead) pushAbsenceCheck(lines, rootRows, null, inTransaction);

    lines.push(`    return Response.json({`);
    // 信封常量（code/msg）来自观察到的样本，逐字写出。
    // 只写顶层键；嵌套路径（含 . 或 [）的常量不写，由 generate-run 记非阻断缺口。
    for (const [key, value] of Object.entries(operation.response_envelope?.constants ?? {})) {
      if (isNestedConstantPath(key)) continue;
      lines.push(`      ${JSON.stringify(key)}: ${JSON.stringify(value)},`);
    }
    if (generatedKey) {
      const writeIndex = writeIndexByOrder.get(generatedKey.statement_order);
      if (writeIndex === undefined) {
        refused.push({
          operation_id: operation.operation_id,
          reasons: ["insert_generated_key 指向的语句不是本路由生成的写语句"],
        });
        continue;
      }
      lines.push(`      data: write${writeIndex}.insertId,`);
      lines.push(`    });`);
      wrapTransaction();
      bodies.push({ operation, api, body: lines.join("\n") });
      continue;
    }
    const successFlag = hasWrite
      ? (operation.response_derived_mappings ?? []).find(
          (mapping) => mapping.source === "success_flag_constant" && mapping.evidence_level === "OBSERVED" && mapping.target_json_path === "data",
        )
      : null;
    if (successFlag) {
      // 成功标志是 Spec 观察到的常量（样本数见缺口说明），不是数据库列的值。
      lines.push(`      data: ${JSON.stringify(successFlag.value)},`);
    } else if (dataPath === "data.list") {
      const totalIndex = totalSource ? readIndexByOrder.get(totalSource.statement_order) : null;
      lines.push(`      data: {`);
      if (totalIndex !== null && totalIndex !== undefined) {
        lines.push(`        total: Number(Object.values(rows${totalIndex}[0] ?? {})[0] ?? 0),`);
      }
      lines.push(`        list: ${rootRows}.map((row) => ({`);
      for (const [column, key, transform, args] of rowMappings) {
        lines.push(`          ${JSON.stringify(key)}: ${readColumn("row", column, transform, args)},`);
      }
      lines.push(`        })),`);
      lines.push(`      },`);
    } else if (objectRead) {
      lines.push(`      data: {`);
      for (const [column, key, transform, args] of objectRead.fields) {
        lines.push(`        ${JSON.stringify(key)}: ${readColumn(`${rootRows}[0]`, column, transform, args)},`);
      }
      lines.push(`      },`);
    } else if (dataPath === "data" && rowMappings.length > 0) {
      lines.push(`      data: ${rootRows}.map((row) => ({`);
      for (const [column, key, transform, args] of rowMappings) {
        lines.push(`        ${JSON.stringify(key)}: ${readColumn("row", column, transform, args)},`);
      }
      lines.push(`      })),`);
    } else {
      refused.push({
        operation_id: operation.operation_id,
        reasons: [`响应根路径 ${JSON.stringify(dataPath)} 的组装形态未实现；不生成兜底响应`],
      });
      continue;
    }
    lines.push(`    });`);
    wrapTransaction();

    bodies.push({ operation, api, body: lines.join("\n") });
  }

  if (bodies.length === 0) return { source: null, refused };

  // ---- 请求形态分派（修复独立审计 F-1）----
  //
  // 旧实现的缺陷：只剩一个操作时直接输出函数体，不校验请求形态。
  // 于是两个操作共用 `GET /api/article/page`、其中"不带 status"那个因为
  // 分页基数未证明而被 readiness 拒绝时，一个不带 status 的请求照样会掉进
  // 保留下来那个操作的函数体，把 `status = NULL` 绑进 SQL 并返回 200 空列表 ——
  // 「被拒绝的操作调用会得到 404、不会执行」这句声明是假的。
  //
  // 现在：每个已生成操作都带上它**被观察到的精确查询参数集合**作为守卫，
  // 请求参数名集合必须与某个已观察形态完全相等才进入该分支；
  // 任何其他形态（包括被拒绝操作的形态、以及从未观察过的形态）在**执行任何 SQL 之前**
  // 返回 501，并把可用形态列出来。不做"包含即匹配"，否则宽泛形态会抢走精确形态。
  const shapeOf = (api) =>
    [...new Set((api?.request?.parameters ?? []).filter((parameter) => parameter.source === "query").map((parameter) => parameter.name))].sort();

  // 本函数内部产生的拒绝（transform 未实现、证据不足等）也属于该路由上被拒绝的形态，
  // 必须和调用方传入的拒绝合并，线上 501 的 reason 才与缺口原因一致。
  const mergedRefusals = new Map();
  for (const entry of [...(refusedOperations ?? []), ...refused]) {
    if (!mergedRefusals.has(entry.operation_id)) mergedRefusals.set(entry.operation_id, { operation_id: entry.operation_id, reasons: [] });
    mergedRefusals.get(entry.operation_id).reasons.push(...entry.reasons);
  }
  const refusedShapes = [...mergedRefusals.values()]
    .map((entry) => ({
      operation_id: entry.operation_id,
      shape: shapeOf(apiById.get(entry.operation_id)),
      reasons: [...new Set(entry.reasons)],
    }))
    .filter((entry) => entry.shape.length > 0 || apiById.has(entry.operation_id));

  const guardLines = [
    `    const observedShape = [...new Set(url.searchParams.keys())].sort().join(",");`,
    `    const supportedShapes = new Map<string, string>(${JSON.stringify(
      bodies.map((entry) => [shapeOf(entry.api).join(","), entry.operation.operation_id]),
    )});`,
    `    const refusedShapes = new Map<string, string>(${JSON.stringify(
      refusedShapes.map((entry) => [entry.shape.join(","), `${entry.operation_id}: ${entry.reasons.join("; ")}`]),
    )});`,
    `    if (!supportedShapes.has(observedShape)) {`,
    `      const refusedReason = refusedShapes.get(observedShape);`,
    `      // 这里必须在任何 runQuery 之前返回。501 = 本工程没有实现这个请求形态。`,
    `      return Response.json(`,
    `        {`,
    `          error: "unsupported request shape",`,
    `          observed_query_parameters: observedShape === "" ? [] : observedShape.split(","),`,
    `          reason: refusedReason ?? "this request shape was never observed during capture",`,
    `          supported_query_parameter_shapes: [...supportedShapes.keys()].map((shape) => (shape === "" ? [] : shape.split(","))),`,
    `        },`,
    `        { status: 501 },`,
    `      );`,
    `    }`,
  ];

  const dispatch = bodies.length === 1
    ? bodies[0].body
    : bodies
        .map((entry, index) => {
          const head = index === 0 ? "    if" : "    } else if";
          return `${head} (observedShape === ${JSON.stringify(shapeOf(entry.api).join(","))}) {\n${entry.body}\n`;
        })
        .join("") +
      "    }\n" +
      // 守卫已经保证 observedShape 在 supportedShapes 里，走到这里说明生成逻辑本身有 bug。
      '    return Response.json({ error: "internal dispatch error" }, { status: 500 });';

  const source = `// GENERATED from this run's Spec package by @baseline/code-generator.
// 每条 SQL、每个参数绑定、每个响应字段都来自 Spec 的证据；不要手改本文件 ——
// 需要修改请改 Spec 并重新生成。
import { runQuery, runWrite, ${usesTransaction ? "withTransaction, Rollback, " : ""}type BindValue } from "@/lib/db";
${uses.clock ? 'import { now } from "@/lib/clock";\n' : ""}${helperSource(uses)}
export const dynamic = "force-dynamic";

export async function ${method}(request: Request) {
  const url = new URL(request.url);
  try {
${guardLines.join("\n")}
${dispatch}
  } catch (error) {
    console.error(${JSON.stringify(`${method} route failed`)}, error);
    return Response.json({ error: "internal error" }, { status: 500 });
  }
}
`;
  return { source, refused };
}
