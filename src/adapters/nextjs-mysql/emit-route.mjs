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

function requestExpression(binding) {
  switch (binding.source) {
    case "query":
      return applyRequestTransform(`url.searchParams.get(${JSON.stringify(binding.source_path)})`, binding);
    case "header":
      return applyRequestTransform(`request.headers.get(${JSON.stringify(binding.source_path)})`, binding);
    case "body":
      // body 的值在 TS 里是 unknown，必须显式收敛到驱动接受的绑定类型 ——
      // 直接传 unknown 会在 tsc 下失败（这是实际验证抓到过的那类错误）。
      return applyRequestTransform(`(body[${JSON.stringify(binding.source_path)}] as BindValue)`, binding);
    default:
      return null;
  }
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
 * 检查一个操作是否可以生成。返回拒绝理由列表；空数组表示可生成。
 * @param {object} operation database-operations 里的操作
 * @param {object} [api] 对应的 api-operations 条目（用于二进制响应判断）
 */
export function refusalReasons(operation, api = null) {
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
    if (binding.transform && !SUPPORTED_REQUEST_TRANSFORMS.has(binding.transform)) {
      reasons.push(`请求侧 transform 未实现：${binding.transform}`);
    }
    if (!["query", "header", "body"].includes(binding.source) && binding.transform !== "page_offset") {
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
  if ((operation.ambiguous_parameter_bindings ?? []).length > 0) {
    reasons.push("存在未消解的参数绑定歧义（ambiguous_parameter_bindings）");
  }
  if ((operation.ambiguous_response_mappings ?? []).length > 0) {
    reasons.push("存在未消解的响应映射歧义（ambiguous_response_mappings）");
  }
  return [...new Set(reasons)];
}

function renderStatement(statement, bindingsBySlot, routeLabel) {
  const args = [];
  let unresolved = null;
  const sql = replaceNamedSqlParameters(statement.parameterized_sql, (name) => {
    const binding = bindingsBySlot.get(name);
    // LIMIT/OFFSET 必须绑定预先算好的数字，不能把原始查询串交给 mysql2。
    if (binding?.transform === "page_offset") {
      args.push("offset");
      return "?";
    }
    if (binding && /^(pageSize|limit)$/i.test(binding.source_path)) {
      args.push("pageSize");
      return "?";
    }
    const expression = binding ? requestExpression(binding) : null;
    if (expression === null) {
      unresolved = name;
      return "?";
    }
    args.push(expression);
    return "?";
  });
  return { sql, args, unresolved, label: routeLabel };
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

/**
 * 生成一个 Route Handler 文件。
 * @returns {{ source: string, refused: Array }}
 */
export function emitRouteFile({ method, operations, apiById, refusedOperations = [] }) {
  const bodies = [];
  const refused = [];

  for (const operation of operations) {
    const reasons = refusalReasons(operation, apiById.get(operation.operation_id));
    if (reasons.length > 0) {
      refused.push({ operation_id: operation.operation_id, reasons });
      continue;
    }
    const api = apiById.get(operation.operation_id);
    const routeLabel = `${method} ${api?.path_template ?? ""} (${operation.operation_id})`;
    const bindingsBySlot = new Map((operation.parameter_bindings ?? []).map((binding) => [binding.placeholder, binding]));
    const statements = operation.statements ?? [];
    const lines = [];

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
    for (const { name: headerName, integerLike } of headerGuardRules(operation)) {
      // 缺失、空、全空白一律视为缺失（trim 仅用于判空）；含逗号视为多值（Fetch 的 Headers#get 会把同名多个 header 拼成 "1, 2"）。
      // 若 Spec 里该 header 的**全部**观察值都是规范整数形态，再要求请求值整串是规范整数 ——
      // 否则 `1abc`、`01` 会被 bigint 列悄悄转成 1。
      // 守卫判断的是**送进 SQL 的那个原值**，不做 trim：HTTP 解析已去掉外层空白，
      // 而 U+00A0 等会被 trim 吃掉的字符若放行，原值进 SQL 后 MySQL 仍会当成 1。
      // 这只是形态校验，不证明头值就是正确的租户。
      const variable = "headerValue";
      const conditions = [`${variable}.trim() === ""`, `${variable}.includes(",")`];
      if (integerLike) conditions.push(`!${CANONICAL_INTEGER.toString()}.test(${variable})`);
      const reason = integerLike ? "header is missing, empty, multi-valued or not integer-like" : "header is missing, empty or multi-valued";
      lines.push(`    {`);
      lines.push(`      const ${variable} = request.headers.get(${JSON.stringify(headerName)}) ?? "";`);
      lines.push(`      if (${conditions.join(" || ")}) {`);
      lines.push(`        return Response.json({ error: "missing required header", header: ${JSON.stringify(headerName)}, reason: ${JSON.stringify(reason)} }, { status: 400 });`);
      lines.push(`      }`);
      lines.push(`    }`);
    }

    const readIndexByOrder = new Map();
    const writeIndexByOrder = new Map();
    statements.forEach((statement, index) => {
      const rendered = renderStatement(statement, bindingsBySlot, routeLabel);
      if (rendered.unresolved) {
        refused.push({
          operation_id: operation.operation_id,
          reasons: [`SQL 里的占位符 :${rendered.unresolved} 在 Spec 的 parameter_bindings 中没有对应绑定`],
        });
        return;
      }
      const isWrite = /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i.test(statement.parameterized_sql);
      if (isWrite) {
        lines.push(`    const write${index} = await runWrite(`);
        lines.push(`      ${JSON.stringify(rendered.sql)},`);
        lines.push(`      [${rendered.args.join(", ")}],`);
        lines.push(`      ${JSON.stringify(routeLabel)},`);
        lines.push(`    );`);
        writeIndexByOrder.set(statement.order, index);
      } else {
        lines.push(`    const rows${index} = await runQuery(`);
        lines.push(`      ${JSON.stringify(rendered.sql)},`);
        lines.push(`      [${rendered.args.join(", ")}],`);
        lines.push(`      ${JSON.stringify(routeLabel)},`);
        lines.push(`    );`);
        readIndexByOrder.set(statement.order, index);
      }
    });
    if (refused.some((entry) => entry.operation_id === operation.operation_id)) continue;

    const { dataPath, rowMappings, totalSource } = responsePlan(operation);
    // 被证明的 insert_generated_key：响应 data 就是这条 INSERT 生成的主键。
    const generatedKey = (operation.response_derived_mappings ?? []).find(
      (mapping) => mapping.source === "insert_generated_key" && mapping.evidence_level === "OBSERVED",
    );
    const rootOrder = operation.result_assembly?.root_statement_order ?? 0;
    const rootRows = `rows${readIndexByOrder.get(rootOrder) ?? 0}`;

    if (objectRead) {
      // 缺失行时的响应 Spec 没有观察（behavior_limits.no_absence_response_observed，NOT_PROVEN）。
      // 不编造"对象不存在"的业务体：返回 501 + 明确的"契约未观察"，与未观察请求形态的处理一致。
      lines.push(`    if (${rootRows}.length === 0) {`);
      lines.push(`      return Response.json(`);
      lines.push(`        { error: "absence response not observed", evidence_level: "NOT_PROVEN", reason: "the Spec has no observation of the response when no row matches" },`);
      lines.push(`        { status: 501 },`);
      lines.push(`      );`);
      lines.push(`    }`);
    }

    lines.push(`    return Response.json({`);
    // 信封常量（code/msg）来自观察到的样本，逐字写出。
    for (const [key, value] of Object.entries(operation.response_envelope?.constants ?? {})) {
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
      bodies.push({ operation, api, body: lines.join("\n") });
      continue;
    }
    if (dataPath === "data.list") {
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
import { runQuery, runWrite, type BindValue } from "@/lib/db";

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
