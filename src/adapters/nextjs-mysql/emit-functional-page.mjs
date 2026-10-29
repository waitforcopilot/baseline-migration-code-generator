/**
 * 功能性页面（frontend.mode = "functional"）。
 *
 * 目标是**功能交互齐全**，不求页面效果还原：页面由已生成的后端操作（API 契约 + 数据库契约）直接派生，
 * 不依赖视觉组件 Spec 的列绑定。派生规则全部来自 Spec，不写死表名/字段名/目标：
 *   - 列表：已生成的、只有 pageNo+pageSize 形状的分页操作；列 = 该操作 response_mappings 的 data.list[].<字段>。
 *     没有分页列表时，退而用“无参数、响应 data 为数组”的无分页列表读（列 = data[].<字段>）：不渲染翻页控件与总数。
 *   - 查询：其它已生成分页形状的 query 参数；提交时的参数名集合必须与某个已生成形状**完全一致**，
 *     否则不发请求（不发出生成路由会 501 的形状）。重置 = 清条件并重新加载无过滤形状。
 *   - 新增/修改/删除/批量删除：由已生成的 create(POST)/get(GET 单对象)/update(PUT)/delete(DELETE) 操作派生；
 *     操作没有生成 → 对应控件不渲染，并写缺口。不渲染会失败的假按钮。
 *   - 请求头：沿用 Spec 观察到的 header 绑定默认值；写操作需要的会话头，页面不能写死用户 id，
 *     必须由架构 frontend.request_headers 显式给出值（配置值，不是登录用户），没给就不渲染写控件。
 *   - 反馈：失败只显示 "HTTP <状态>：<响应体原文前 200 字>"，不编造业务文案。
 * 每个控件带 data-testid/data-action，供验证脚本使用。
 */

import { statementAppliesPlan } from "./emit-route.mjs";

const WRITE_RE = /^\s*(INSERT|UPDATE|DELETE|REPLACE)\b/i;

function jsx(value) {
  return JSON.stringify(String(value ?? ""));
}

/** WHERE <column> = :placeholder 里 placeholder 对应的列。 */
function columnOfPlaceholder(dbOperation, placeholder) {
  for (const statement of dbOperation?.statements ?? []) {
    const match = new RegExp(`\\b([A-Za-z_][A-Za-z0-9_]*)\\s*=\\s*:${placeholder}\\b`, "i").exec(statement.parameterized_sql ?? "");
    if (match) return match[1].toLowerCase();
  }
  return null;
}

function bindingFor(dbOperation, source, path) {
  return (dbOperation?.parameter_bindings ?? []).find((binding) => binding.source === source && binding.source_path === path) ?? null;
}

/** 语句的主表：UPDATE <t> / INSERT INTO <t> / 首个 FROM <t>。 */
function tableOfStatement(sql) {
  const match = /^\s*(?:UPDATE\s+|INSERT\s+(?:IGNORE\s+)?INTO\s+|REPLACE\s+INTO\s+)([A-Za-z_][A-Za-z0-9_]*)/i.exec(sql ?? "") ?? /\bFROM\s+([A-Za-z_][A-Za-z0-9_]*)/i.exec(sql ?? "");
  return match ? match[1].toLowerCase() : null;
}

/** 读操作（SELECT）读的表：第一条语句的 FROM。 */
function readTableOf(dbOperation) {
  return tableOfStatement(dbOperation?.statements?.[0]?.parameterized_sql);
}

/**
 * 语句里 `列 = :占位符`（SET / WHERE）与 INSERT 的 (列...) VALUES (值...) 对位，得到 { table, column, placeholder } 列表。
 * 纯文本规则，不依赖表名/列名字面量。
 */
function columnPlaceholderPairs(dbOperation) {
  const pairs = [];
  for (const statement of dbOperation?.statements ?? []) {
    const sql = statement.parameterized_sql ?? "";
    const table = tableOfStatement(sql);
    if (!table) continue;
    const insert = /^\s*(?:INSERT|REPLACE)\s+(?:IGNORE\s+)?INTO\s+[A-Za-z_][A-Za-z0-9_]*\s*\(([^)]*)\)\s*VALUES\s*\(([^)]*)\)/i.exec(sql);
    if (insert) {
      const columns = insert[1].split(",").map((entry) => entry.trim().toLowerCase());
      const values = insert[2].split(",").map((entry) => entry.trim());
      columns.forEach((column, index) => {
        const placeholder = /^:([A-Za-z0-9_]+)$/.exec(values[index] ?? "")?.[1];
        if (placeholder) pairs.push({ table, column, placeholder });
      });
      continue;
    }
    for (const match of sql.matchAll(/\b([A-Za-z_][A-Za-z0-9_]*)\s*=\s*:([A-Za-z0-9_]+)/g)) pairs.push({ table, column: match[1].toLowerCase(), placeholder: match[2] });
  }
  return pairs;
}

/**
 * 父子表外键证据：create 操作里某个 INSERT 的列取值是 last_insert_id_of_statement 绑定（主 INSERT 生成的主键），
 * 即 { childTable, column, parentTable }。没有这类绑定就没有证据（不按列名/表名猜）。
 */
function childLinksOf(createDb) {
  const parentOf = new Map();
  for (const binding of createDb?.parameter_bindings ?? []) {
    if (binding.transform === "last_insert_id_of_statement" && binding.table) parentOf.set(binding.placeholder, String(binding.table).toLowerCase());
  }
  const links = [];
  for (const pair of columnPlaceholderPairs(createDb)) {
    if (parentOf.has(pair.placeholder) && pair.table !== parentOf.get(pair.placeholder)) links.push({ childTable: pair.table, column: pair.column, parentTable: parentOf.get(pair.placeholder) });
  }
  return links;
}

/** 读操作的返回字段：数组 data[].<f> 或 单对象 data.<f>（列 → 字段名）。 */
function responseFieldsOf(dbOperation, array) {
  const re = array ? /^data\[\]\.([^.[\]]+)$/ : /^data\.([^.[\]]+)$/;
  const fields = [];
  for (const mapping of dbOperation?.response_mappings ?? []) {
    const match = re.exec(mapping.target_json_path);
    if (match) fields.push({ field: match[1], column: String(mapping.source_alias ?? mapping.source_column).toLowerCase() });
  }
  return fields;
}

/** 列表行字段：分页列表是 data.list[].<f>；无分页列表（data 是裸数组）是 data[].<f>。 */
function dataListFields(dbOperation, paged = true) {
  const seen = new Set();
  const fields = [];
  const re = paged ? /^data\.list\[\]\.([^.[\]]+)$/ : /^data\[\]\.([^.[\]]+)$/;
  for (const mapping of dbOperation?.response_mappings ?? []) {
    const match = re.exec(mapping.target_json_path);
    if (!match || seen.has(match[1])) continue;
    seen.add(match[1]);
    fields.push({ field: match[1], column: String(mapping.source_alias ?? mapping.source_column).toLowerCase(), transform: mapping.transform });
  }
  return fields;
}

function objectFields(dbOperation) {
  const fields = [];
  for (const mapping of dbOperation?.response_mappings ?? []) {
    const match = /^data\.([^.[\]]+)$/.exec(mapping.target_json_path);
    if (match) fields.push({ field: match[1], column: String(mapping.source_alias ?? mapping.source_column).toLowerCase(), transform: mapping.transform });
  }
  return fields;
}

/**
 * 列头文案：Spec 页面分析里“表头那一行”的观察文案。用列表行里已绑定到该字段的单元格的横坐标，
 * 在表头行里取最近的一个表头（距离不超过阈值，且一个表头只给一个字段，操作列不参与）；没有已绑定单元格、
 * 距离太远或有冲突的字段返回 null（调用方用字段名）。这是按位置的对应（DERIVED），不是按名字证明的。
 * 旧做法按字段序号逐个对表头，字段顺序与页面列序不同、或操作列夹在表头中间时会错位。
 */
function observedHeaderTexts(componentsSpec, fields, paged = true, listOperationIds = null) {
  const cellRe = paged ? /^data\.list\[\]\.([^.[\]]+)$/ : /^data\[\]\.([^.[\]]+)$/;
  const cellX = new Map();
  const headerRows = [];
  for (const component of componentsSpec?.components ?? []) {
    if (!component.is_dom_container) continue;
    const labels = component.labels ?? [];
    for (const label of labels) {
      const match = label.data_binding?.bound ? cellRe.exec(label.data_binding.target_json_path ?? "") : null;
      // 一页多张列表（如字典管理左右两表）时，只用绑定到本页驱动列表同一路径的单元格；绑定里没有操作信息的照旧使用。
      const boundOps = [label.data_binding?.operation_id, ...(label.data_binding?.observed_in_operations ?? [])].filter(Boolean);
      if (match && listOperationIds && boundOps.length > 0 && !boundOps.some((id) => listOperationIds.has(id))) continue;
      if (match && label.rect) cellX.set(match[1], [...(cellX.get(match[1]) ?? []), label.rect.x]);
    }
    const unbound = labels.filter((label) => !label.data_binding?.bound && label.data_binding?.reason === "no_matching_field_value" && label.rect);
    if (unbound.length === 0) continue;
    const minY = Math.min(...unbound.map((label) => label.rect.y));
    const row = unbound.filter((label) => Math.abs(label.rect.y - minY) < 4 && String(label.text).trim() !== "操作").sort((left, right) => left.rect.x - right.rect.x);
    if (row.length >= 2) headerRows.push(row);
  }
  const result = fields.map(() => null);
  if (cellX.size === 0 || headerRows.length === 0) return null;
  const median = (values) => [...values].sort((x, y) => x - y)[Math.floor(values.length / 2)];
  const THRESHOLD = 80;
  let best = null;
  for (const row of headerRows) {
    const picks = fields.map((entry) => {
      const xs = cellX.get(entry.field);
      if (!xs) return null;
      const x = median(xs);
      let nearest = null;
      for (const header of row) if (nearest === null || Math.abs(header.rect.x - x) < Math.abs(nearest.rect.x - x)) nearest = header;
      return nearest && Math.abs(nearest.rect.x - x) <= THRESHOLD ? nearest : null;
    });
    const used = new Map();
    for (const header of picks) if (header) used.set(header, (used.get(header) ?? 0) + 1);
    const texts = picks.map((header) => (header && used.get(header) === 1 ? String(header.text) : null));
    const count = texts.filter(Boolean).length;
    if (best === null || count > best.count) best = { texts, count };
  }
  return best && best.count > 0 ? best.texts : null;
}

/**
 * body 展平路径 → 段：`[n]` 是数组下标（数字），其余是对象键。与 emit-route.mjs 的 bodyRef 同一规则
 * （demo03courses[0].name → ["demo03courses", 0, "name"]）。解析不了的当作单段键。
 */
export function parseBodyPath(path) {
  const segments = [];
  for (const part of String(path).split(".")) {
    const match = /^([^\[\]]*)((?:\[\d+\])*)$/.exec(part);
    if (!match) return [String(path)];
    if (match[1] !== "") segments.push(match[1]);
    for (const index of match[2].matchAll(/\[(\d+)\]/g)) segments.push(Number(index[1]));
  }
  return segments;
}

function valueAtSegments(root, segments) {
  let current = root;
  for (const segment of segments) {
    if (current === null || typeof current !== "object") return undefined;
    current = current[segment];
  }
  return current;
}

function exampleOf(parameter) {
  const examples = parameter?.examples ?? (parameter?.example !== undefined ? [parameter.example] : []);
  return examples.length > 0 ? examples[0] : null;
}

function isLongText(value) {
  return typeof value === "string" && (/[<\n]/.test(value) || value.length > 60);
}

/**
 * @returns {{ source: string|null, deviations: Array, driving_operation: string|null, refusal: string|null,
 *            data_endpoint?: string, request_headers?: object, controls?: string[] }}
 */
export function emitFunctionalPage({
  apiOperations,
  databaseOperations,
  implementedOperationIds,
  componentsSpec = null,
  routePath,
  requestHeaderOverrides = {},
  sessionHeader = null,
  scope = null,
  detailLink = null,
}) {
  const deviations = [];
  const gap = (id, text, note, impact = "页面在这一处缺少对应功能或说明。", owner_stage = "code-generator / spec-analyzer") =>
    deviations.push({ kind: "functional", gap_id: id, component_id: null, text, note, impact, owner_stage });
  const implemented = new Set(implementedOperationIds);
  const db = new Map(databaseOperations.map((operation) => [operation.operation_id, operation]));
  const apis = apiOperations.filter((operation) => implemented.has(operation.operation_id));
  const queryParams = (api) => (api.request?.parameters ?? []).filter((parameter) => parameter.source === "query");
  const bodyParams = (api) => (api.request?.parameters ?? []).filter((parameter) => parameter.source === "body");
  const shapeOf = (api) => [...new Set(queryParams(api).map((parameter) => parameter.name))].sort();

  // ---- 1. 列表驱动操作：分页形状，且没有任何过滤参数 ----
  const listCandidates = apis.filter(
    (api) =>
      api.method === "GET" &&
      queryParams(api).some((parameter) => parameter.behavior === "pagination_page") &&
      queryParams(api).some((parameter) => parameter.behavior === "pagination_size") &&
      db.get(api.operation_id)?.response_envelope?.data_path === "data.list" &&
      (!scope || api.path_template === scope.pathTemplate),
  );
  const pagingNames = (api) => queryParams(api).filter((parameter) => parameter.behavior === "pagination_page" || parameter.behavior === "pagination_size").map((parameter) => parameter.name);
  // 从表子页面（scope）：驱动形状是“分页参数 + 关联参数”，关联参数的值来自页面地址（由主页面行链接带入）。
  let unfiltered = scope
    ? listCandidates.find((api) => { const extra = shapeOf(api).filter((name) => !pagingNames(api).includes(name)); return extra.length === 1 && extra[0] === scope.linkParam; })
    : listCandidates.find((api) => shapeOf(api).length === pagingNames(api).length);
  let paged = true;
  // 无分页列表：GET、没有任何 query 参数、响应 data 是数组（payload_kind=array 且 data_path=data）。
  const isFlatArrayRead = (api) =>
    api.method === "GET" &&
    !queryParams(api).some((parameter) => parameter.behavior === "pagination_page" || parameter.behavior === "pagination_size") &&
    db.get(api.operation_id)?.response_envelope?.payload_kind === "array" &&
    db.get(api.operation_id)?.response_envelope?.data_path === "data";
  const flatSiblings = (api) => apis.filter((other) => isFlatArrayRead(other) && other.path_template === api.path_template && other.method === api.method);
  if (!unfiltered && !scope) {
    const flatCandidates = apis.filter((api) => isFlatArrayRead(api) && queryParams(api).length === 0 && dataListFields(db.get(api.operation_id), false).length > 0);
    // 多个无参数数组读（不同路径）时，取同路径带过滤形状最多者；仍并列 → 不猜，拒绝。
    const best = Math.max(-1, ...flatCandidates.map((api) => flatSiblings(api).length));
    const top = flatCandidates.filter((api) => flatSiblings(api).length === best);
    if (top.length > 1) {
      return {
        source: null,
        deviations,
        driving_operation: null,
        refusal: `有 ${top.length} 个无参数的数组列表读（${top.map((api) => api.path_template).join(", ")}）并列，无法唯一确定页面的列表来源；不猜，不生成页面。`,
      };
    }
    if (top.length === 1) {
      unfiltered = top[0];
      paged = false;
    }
  }
  if (!unfiltered) {
    return {
      source: null,
      deviations,
      driving_operation: null,
      refusal: "功能性页面需要一个已生成的无过滤分页列表操作（只有 pageNo+pageSize 形状），或一个无分页列表操作（无参数、响应 data 为数组），但都没有找到；不生成页面。",
    };
  }
  const listDb = db.get(unfiltered.operation_id);
  const pageParam = paged ? queryParams(unfiltered).find((parameter) => parameter.behavior === "pagination_page").name : null;
  const sizeParam = paged ? queryParams(unfiltered).find((parameter) => parameter.behavior === "pagination_size").name : null;
  const pageSize = paged ? Number(exampleOf(queryParams(unfiltered).find((parameter) => parameter.name === sizeParam)) ?? 20) : null;
  const firstPage = paged ? Number(unfiltered.request.parameters.find((parameter) => parameter.name === pageParam)?.pagination_base ?? exampleOf(queryParams(unfiltered).find((parameter) => parameter.name === pageParam)) ?? 1) : null;
  const sameRoute = paged
    ? listCandidates.filter((api) => api.path_template === unfiltered.path_template && api.method === unfiltered.method)
    : flatSiblings(unfiltered);
  const hasTotal = paged && Boolean(listDb?.pagination?.total_source);

  // 驱动列表操作绑定了会话来源：页面不能提供会话用户 → 拒绝（同视觉模式）
  const sessionBound = (dbOperation) => (dbOperation?.parameter_bindings ?? []).some((binding) => binding.source === "session");
  if (sessionBound(listDb)) {
    return {
      source: null,
      deviations,
      driving_operation: unfiltered.operation_id,
      refusal: `页面取数操作 ${unfiltered.operation_id} 绑定了会话来源（session），页面不能写死会话用户；不生成页面。`,
    };
  }

  // ---- 2. 列 ----
  const fields = dataListFields(listDb, paged);
  if (fields.length === 0) {
    return { source: null, deviations, driving_operation: unfiltered.operation_id, refusal: `列表操作的 response_mappings 里没有任何 ${paged ? "data.list[]" : "data[]"}.<字段>，无法派生表格列；不生成页面。` };
  }
  if (!paged) {
    gap(
      "G3-functional-flat-list-for-tree",
      "无分页列表（可能是树表）",
      "采集到的列表读没有分页参数，响应 data 是裸数组（可能是树表：元素带父级引用列）；页面按扁平列表展示，不还原树形层级，不渲染翻页控件与总数。",
      "页面没有树形缩进/展开，也没有分页；父级引用只是普通一列。",
      "项目组架构（页面形态）/ spec-analyzer（补证树结构）",
    );
  }
  const listOperationIds = new Set(apiOperations.filter((api) => api.method === unfiltered.method && api.path_template === unfiltered.path_template).map((api) => api.operation_id));
  const headerTexts = observedHeaderTexts(componentsSpec, fields, paged, listOperationIds);
  gap(
    headerTexts ? "G3-functional-header-text-by-position" : "G3-functional-header-text-by-field-name",
    "列头文案",
    headerTexts
      ? "列头取 Spec 页面分析里表头那一行的观察文案，按“列表行里已绑定到该字段的单元格横坐标最近的表头”对应（按位置，不是按名字证明）；没有已绑定单元格、距离太远或冲突的字段，列头直接用字段名。"
      : "Spec 页面分析里没有能与字段数对上的表头行，列头直接用响应字段名。",
    "列头文案按位置对应，可能与字段不完全对应。",
  );
  const columns = fields.map((entry, index) => ({
    field: entry.field,
    label: headerTexts?.[index] ?? entry.field,
    kind: entry.transform === "mysql_datetime_to_epoch_ms" ? "datetime" : "text",
  }));

  // ---- 3. 主键：get 操作的 query 参数所绑定的列，对应到列表里的字段 ----
  // 单对象读候选：GET、返回单对象、单个 query 参数。其中“子表读取”（读的表+参数列恰是 create 里
  // 以主 INSERT 生成键填充的外键列）不是主表对象读，先排除；剩下的按“返回字段与列表字段重合数”取唯一最高，
  // 并列最高 → 不猜，记缺口、不选。
  const objectReads = apis.filter((api) => api.method === "GET" && db.get(api.operation_id)?.response_envelope?.payload_kind === "object" && (db.get(api.operation_id)?.response_envelope?.data_path ?? null) === null && queryParams(api).length === 1);
  // 写操作只取“写本页列表那张表”的：一页的 Spec 里可能有别的资源的写操作（字典管理页同时有字典类型与字典数据的增删改，
  // 列表是类型表时，旧做法按出现顺序取到数据表的 create/update/delete）。列表表名取不到时不过滤（保持旧行为）。
  const listTable = readTableOf(listDb);
  const writesListTable = (api) => {
    if (!listTable) return true;
    return (db.get(api.operation_id)?.statements ?? []).some((statement) => /^\s*(INSERT|REPLACE|UPDATE|DELETE)\b/i.test(statement.parameterized_sql ?? "") && tableOfStatement(statement.parameterized_sql) === listTable);
  };
  const writeCandidates = apis.filter(writesListTable);
  const createForLinks = writeCandidates.find((api) => api.method === "POST" && (db.get(api.operation_id)?.response_derived_mappings ?? []).some((mapping) => mapping.source === "insert_generated_key" && mapping.evidence_level === "OBSERVED")) ?? null;
  const childLinks = childLinksOf(createForLinks ? db.get(createForLinks.operation_id) : null);
  const paramColumnOf = (api) => {
    const dbOperation = db.get(api.operation_id);
    const parameter = queryParams(api)[0];
    const binding = parameter ? bindingFor(dbOperation, "query", parameter.name) : null;
    return binding ? columnOfPlaceholder(dbOperation, binding.placeholder) : null;
  };
  const isChildRead = (api) => childLinks.some((link) => link.childTable === readTableOf(db.get(api.operation_id)) && link.column === paramColumnOf(api));
  const listFieldNames = new Set(fields.map((entry) => entry.field));
  const getCandidates = objectReads.filter((api) => !isChildRead(api));
  const overlapOf = (api) => objectFields(db.get(api.operation_id)).filter((entry) => listFieldNames.has(entry.field)).length;
  const bestOverlap = Math.max(-1, ...getCandidates.map(overlapOf));
  const bestReads = getCandidates.filter((api) => overlapOf(api) === bestOverlap);
  const getApi = bestReads.length === 1 ? bestReads[0] : null;
  if (bestReads.length > 1) {
    gap(
      "G3-functional-get-ambiguous",
      "按主键读取",
      `有 ${bestReads.length} 个单对象读取操作（${bestReads.map((api) => api.path_template).join(", ")}）与列表字段的重合数并列最高（${bestOverlap}），无法唯一确定主表对象读取；不猜，修改/删除/批量删除控件不渲染。`,
      "页面没有修改/删除/批量删除功能。",
      "spec-analyzer（读取操作归属）/ code-generator",
    );
  }
  const getDb = getApi ? db.get(getApi.operation_id) : null;
  const pkParamOf = (api, dbOperation) => {
    const parameter = queryParams(api)[0];
    const binding = parameter ? bindingFor(dbOperation, "query", parameter.name) : null;
    return { param: parameter?.name ?? null, column: binding ? columnOfPlaceholder(dbOperation, binding.placeholder) : null };
  };
  const getPk = getApi ? pkParamOf(getApi, getDb) : { param: null, column: null };
  const pkListField = getPk.column ? fields.find((entry) => entry.column === getPk.column)?.field ?? null : null;

  // ---- 4. 请求头 ----
  const requestHeaders = {};
  const usedDbOperations = [listDb, getDb].filter(Boolean);
  const writeApis = {
    create: writeCandidates.find((api) => api.method === "POST" && (db.get(api.operation_id)?.response_derived_mappings ?? []).some((mapping) => mapping.source === "insert_generated_key" && mapping.evidence_level === "OBSERVED")) ?? null,
    update: writeCandidates.find((api) => /^(PUT|PATCH)$/.test(api.method) && bodyParams(api).length > 0) ?? null,
    remove: null,
    batch: null,
  };
  const deletes = writeCandidates.filter((api) => api.method === "DELETE" && queryParams(api).length === 1);
  for (const api of deletes) {
    // 批量删除 = 该操作有 Spec 的列表绑定（kind list，如 comma_list_to_in_list）；参数名取列表绑定的 source_path。
    const listBinding = (db.get(api.operation_id)?.parameter_bindings ?? []).find((binding) => binding.source === "query" && binding.kind === "list");
    if (listBinding) writeApis.batch ??= { api, param: listBinding.source_path, separator: listBinding.separator ?? "," };
    else writeApis.remove ??= api;
  }
  const allDbForHeaders = [...usedDbOperations, ...[writeApis.create, writeApis.update, writeApis.remove, writeApis.batch?.api].filter(Boolean).map((api) => db.get(api.operation_id))].filter(Boolean);
  for (const dbOperation of allDbForHeaders) {
    for (const binding of (dbOperation.parameter_bindings ?? []).filter((entry) => entry.source === "header")) {
      const name = String(binding.source_path).toLowerCase();
      if (requestHeaders[name] !== undefined) continue;
      const value = requestHeaderOverrides[name] !== undefined ? requestHeaderOverrides[name] : binding.value;
      if (value === null || value === undefined || String(value) === "") {
        return { source: null, deviations, driving_operation: unfiltered.operation_id, refusal: `页面操作 ${dbOperation.operation_id} 需要请求头 ${name}，Spec 没有观察值，架构输入 frontend.request_headers 也没有提供；不生成页面。` };
      }
      requestHeaders[name] = String(value);
    }
  }
  for (const [name, value] of Object.entries(requestHeaders)) {
    gap(
      `G3-functional-header-default-${name}`,
      name,
      `页面请求携带${requestHeaderOverrides[name] !== undefined ? "架构输入 frontend.request_headers 提供的" : "采集时观察到的"} ${name} 值；Spec 无法区分它是请求头、会话派生还是常量；换环境需改架构输入并重新生成。`,
      `页面请求的 ${name} 是写进前端代码的默认值，不是登录态；值不对时后端按头守卫返回 400。`,
      "项目组架构（前端请求配置）/ spec-analyzer（补证 header 来源）",
    );
    void value;
  }

  // 会话头：写操作需要；页面只携带架构显式给出的配置值
  const sessionName = sessionHeader ? String(sessionHeader).toLowerCase() : null;
  const sessionValue = sessionName ? requestHeaderOverrides[sessionName] : undefined;
  const writeNeedsSession = (api) => sessionBound(db.get(api.operation_id));
  const canWrite = (api) => !writeNeedsSession(api) || (sessionName && sessionValue !== undefined && sessionValue !== "");
  let sessionGapNeeded = false;

  // ---- 5. 查询形状与过滤项 ----
  const filterDefs = [];
  const shapes = [];
  for (const api of sameRoute) {
    const names = shapeOf(api);
    const paging = new Set(pagingNames(api));
    const extra = names.filter((name) => !paging.has(name));
    shapes.push(extra);
    const visible = scope ? extra.filter((name) => name !== scope.linkParam) : extra;
    if (visible.length !== 1) continue;
    if (scope && !extra.includes(scope.linkParam)) continue;
    const only = visible[0];
    const parameter = queryParams(api).find((entry) => entry.name === only);
    const dbOperation = db.get(api.operation_id);
    const count = (dbOperation?.parameter_bindings ?? []).filter((binding) => binding.source === "query" && binding.source_path === only && binding.statement_order === (dbOperation.parameter_bindings.find((entry) => entry.source === "query" && entry.source_path === only)?.statement_order)).length || 1;
    const examples = [...new Set((parameter.examples ?? []).map((value) => String(value)))];
    let kind = "text";
    if (count > 1) kind = "multi";
    else if (parameter.type === "number" && examples.length >= 2) kind = "select";
    else if (parameter.type === "number") kind = "number";
    filterDefs.push({ name: only, kind, count, options: kind === "select" ? examples : [] });
  }
  const comboShapes = [];
  for (const extra of shapes.filter((entry) => (scope ? entry.filter((name) => name !== scope.linkParam) : entry).length > 1)) {
    const label = [...extra].sort().join(",");
    if (!comboShapes.includes(label)) comboShapes.push(label);
  }
  if (comboShapes.length > 0) {
    // 多参数形状已进入 CONFIG.shapes，查询项按单参数渲染；已填查询项集合与某个形状完全一致才发请求
    gap(
      "G3-functional-filter-combinations",
      "查询组合",
      `页面会对已观察到的组合形状发请求：${comboShapes.map((entry) => `(${entry})`).join("、")}（同时填写这些查询项，且不填其它查询项）。只有采集到的组合会发请求；其它未采集的组合（例如三项同时填写）不发请求并提示，不发出生成路由会拒绝的形状。翻页沿用当前已应用的形状。`,
      "未采集组合的行为 NOT_PROVEN（原系统是否支持未观察）。",
    );
  } else {
    gap(
      "G3-functional-filter-single-shape",
      "查询组合",
      "已生成的过滤形状都是单参数形状；同时填写多个查询条件时页面不发请求并提示（不发出生成路由会拒绝的形状）。翻页沿用当前已应用的形状。",
      "不支持组合查询；与原系统是否支持组合查询无关（Spec 只观察到单参数形状）。",
    );
  }

  // ---- 6. 表单字段（create/update） ----
  // 主子表嵌套：body 参数（如 array/object 型）在数据库契约里被绑定到展平路径叶子（demo03courses[0].name），
  // 此时表单渲染这些叶子，不渲染整个 array/object 参数；提交时按同一路径规则还原嵌套请求体。
  const formFields = (api, { nestedManual = false } = {}) => {
    const dbOperation = db.get(api.operation_id);
    const fieldsOf = (parameter) => {
      const nestedPaths = [];
      for (const binding of dbOperation?.parameter_bindings ?? []) {
        if (binding.source !== "body") continue;
        const path = String(binding.source_path);
        if ((path.startsWith(`${parameter.name}[`) || path.startsWith(`${parameter.name}.`)) && !nestedPaths.includes(path)) nestedPaths.push(path);
      }
      if (nestedPaths.length === 0) {
        const binding = bindingFor(dbOperation, "body", parameter.name);
        const example = exampleOf(parameter);
        let kind = "text";
        if (binding?.transform === "epoch_ms_to_mysql_datetime") kind = "datetime";
        else if (binding?.transform === "boolean_to_bit") kind = "boolean";
        else if (parameter.type === "number") kind = "number";
        else if (isLongText(example)) kind = "textarea";
        // 采集里观察到过空字符串（如字典数据修改时的 colorType: ""）的字段，页面允许留空并原样发送空串。
        const allowEmpty = kind === "text" && (parameter.examples ?? [parameter.example]).some((value) => value === "");
        return [{ name: parameter.name, label: parameter.name, kind, sendAs: kind === "boolean" ? "boolean" : typeof example === "string" && kind === "datetime" ? "string" : "number", ...(allowEmpty ? { allowEmpty: true } : {}) }];
      }
      // 带 applies_when 的数组（子表多行）：下标 > 0 的行是可选行，整行留空 → 请求体省略该行；行数不超过观察到的最大长度。
      const optionalArrays = nestedManual ? new Map() : statementAppliesPlan(dbOperation ?? {})?.arrays ?? new Map();
      const optionalOf = (segments) => {
        const arrayName = segments[0];
        if (!optionalArrays.has(arrayName) || typeof segments[1] !== "number") return null;
        const maxRows = Math.max(...optionalArrays.get(arrayName));
        if (segments[1] < 1) return null;
        return { group: `${arrayName}[${segments[1]}]`, beyondMax: segments[1] >= maxRows };
      };
      return nestedPaths.filter((path) => !optionalOf(parseBodyPath(path))?.beyondMax).map((path) => {
        const segments = parseBodyPath(path);
        const binding = bindingFor(dbOperation, "body", path);
        const example = valueAtSegments({ [parameter.name]: exampleOf(parameter) }, segments);
        let kind = "text";
        if (binding?.transform === "epoch_ms_to_mysql_datetime") kind = "datetime";
        else if (binding?.transform === "boolean_to_bit") kind = "boolean";
        else if (typeof example === "number") kind = "number";
        else if (isLongText(example)) kind = "textarea";
        const optional = optionalOf(segments);
        const label = nestedManual ? `${path}（需手工提供，Spec 未采集到子表读取）` : optional ? `${path}（可选：整行留空则省略该行）` : path;
        return {
          name: path,
          label,
          kind,
          sendAs: kind === "boolean" ? "boolean" : typeof example === "string" && kind === "datetime" ? "string" : "number",
          path: segments,
          ...(optional ? { optionalGroup: optional.group } : {}),
        };
      });
    };
    return bodyParams(api).flatMap(fieldsOf);
  };
  const create = writeApis.create && canWrite(writeApis.create) ? { api: writeApis.create, fields: formFields(writeApis.create) } : null;
  const getFieldNames = new Set(objectFields(getDb).map((entry) => entry.field));
  const updateReady = writeApis.update && canWrite(writeApis.update) && getApi && getPk.param && pkListField;
  const update = updateReady ? { api: writeApis.update, fields: formFields(writeApis.update, { nestedManual: true }) } : null;
  const updateIdField = update ? update.fields.filter((field) => !field.path).find((field) => {
    const binding = bindingFor(db.get(update.api.operation_id), "body", field.name);
    return binding && columnOfPlaceholder(db.get(update.api.operation_id), binding.placeholder) === getPk.column;
  })?.name ?? null : null;
  const updateFinal = update && updateIdField ? { ...update, idField: updateIdField, fields: update.fields.filter((field) => field.name !== updateIdField) } : null;

  // ---- 6b. 子表读取回填修改表单 ----
  // 叶子 → (表, 列)：由 update 的 SET/WHERE 语句里 `列 = :叶子占位符` 得到；同一参数（如 courses）下的叶子按“落在哪张表的最多”
  // 唯一确定该参数对应的子表（并列不猜）。子表读取 = 读该表、参数列恰是 create 里以主表生成键填充的外键列、
  // 且父表就是主表对象读读的表；参数值取行主键。返回字段按“列”对应到叶子（不是靠名字）。数组响应取 [0]（页面只支持下标 [0]）。
  const children = [];
  const childBackfilled = new Set();
  if (updateFinal && getApi) {
    const updateDb = db.get(updateFinal.api.operation_id);
    const mainTable = readTableOf(getDb);
    const pairs = columnPlaceholderPairs(updateDb);
    const leafPlaceholder = (field) => bindingFor(updateDb, "body", field.name)?.placeholder ?? null;
    const groups = new Map();
    for (const field of updateFinal.fields.filter((entry) => entry.path)) {
      const key = String(field.path[0]);
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key).push(field);
    }
    for (const leaves of groups.values()) {
      const votes = new Map();
      for (const leaf of leaves) {
        const tables = new Set(pairs.filter((pair) => pair.placeholder === leafPlaceholder(leaf)).map((pair) => pair.table));
        for (const table of tables) votes.set(table, (votes.get(table) ?? 0) + 1);
      }
      const top = Math.max(0, ...votes.values());
      const topTables = [...votes].filter(([, count]) => count === top).map(([table]) => table);
      if (topTables.length !== 1) continue;
      const childTable = topTables[0];
      const readers = apis.filter((api) => api.method === "GET" && queryParams(api).length === 1 && api !== getApi).filter((api) => readTableOf(db.get(api.operation_id)) === childTable &&
        childLinks.some((link) => link.childTable === childTable && link.parentTable === mainTable && link.column === paramColumnOf(api)));
      if (readers.length !== 1) continue;
      const reader = readers[0];
      const readerDb = db.get(reader.operation_id);
      const array = readerDb.response_envelope?.payload_kind === "array";
      const responseFields = responseFieldsOf(readerDb, array);
      const parameter = queryParams(reader)[0];
      const mapped = [];
      for (const leaf of leaves) {
        const column = pairs.find((pair) => pair.placeholder === leafPlaceholder(leaf) && pair.table === childTable)?.column;
        const response = column ? responseFields.find((entry) => entry.column === column) : null;
        if (response) mapped.push({ name: leaf.name, key: response.field });
      }
      if (mapped.length === 0) continue;
      children.push({ path: reader.path_template, param: parameter.name, array, fields: mapped, table: childTable });
      for (const entry of mapped) childBackfilled.add(entry.name);
    }
    // 子表读取自身的请求头（沿用同一规则；缺值 → 放弃回填，不影响其它控件）
    for (let index = children.length - 1; index >= 0; index -= 1) {
      const reader = apis.find((api) => api.path_template === children[index].path && api.method === "GET");
      const added = {};
      let ok = true;
      for (const binding of (db.get(reader.operation_id).parameter_bindings ?? []).filter((entry) => entry.source === "header")) {
        const name = String(binding.source_path).toLowerCase();
        if (requestHeaders[name] !== undefined || added[name] !== undefined) continue;
        const value = requestHeaderOverrides[name] !== undefined ? requestHeaderOverrides[name] : binding.value;
        if (value === null || value === undefined || String(value) === "") ok = false;
        else added[name] = String(value);
      }
      if (!ok) {
        for (const entry of children[index].fields) childBackfilled.delete(entry.name);
        children.splice(index, 1);
      } else Object.assign(requestHeaders, added);
    }
    for (const field of updateFinal.fields) {
      if (field.path && childBackfilled.has(field.name)) field.label = `${field.name}（由子表读取回填，读不到时需手工提供）`;
    }
  }
  const removeOk = writeApis.remove && canWrite(writeApis.remove) && getPk.column && pkListField &&
    columnOfPlaceholder(db.get(writeApis.remove.operation_id), bindingFor(db.get(writeApis.remove.operation_id), "query", queryParams(writeApis.remove)[0].name)?.placeholder ?? "") === getPk.column;
  const remove = removeOk ? { api: writeApis.remove, param: queryParams(writeApis.remove)[0].name } : null;
  const batchOk = writeApis.batch && canWrite(writeApis.batch.api) && pkListField;
  const batch = batchOk ? { api: writeApis.batch.api, param: writeApis.batch.param, separator: writeApis.batch.separator } : null;

  for (const [key, api] of [["create", writeApis.create], ["update", writeApis.update], ["delete", writeApis.remove], ["batch-delete", writeApis.batch?.api]]) {
    if (api && !canWrite(api)) sessionGapNeeded = true;
  }
  if (sessionGapNeeded) {
    gap(
      "G3-functional-write-controls-no-session",
      "写操作控件",
      `写操作需要会话头${sessionName ? ` ${sessionName}` : "，但架构未声明会话来源（session.user_id）"}；页面不能写死用户 id，也没有在架构输入 frontend.request_headers 里给出该头的值，因此需要会话的写控件（新增/修改/删除/批量删除）不渲染。`,
      "页面只读。",
      "项目组架构（前端请求配置）",
    );
  }
  if (!writeApis.create) gap("G3-functional-create-missing", "新增", "没有已生成的 create 操作（POST + insert_generated_key），新增控件不渲染。");
  if (writeApis.create && create === null && !sessionGapNeeded) gap("G3-functional-create-missing", "新增", "create 操作无法派生表单，新增控件不渲染。");
  if (!writeApis.update) gap("G3-functional-update-missing", "修改", "没有已生成的 update 操作，修改控件不渲染。");
  else if (!updateFinal && canWrite(writeApis.update)) gap("G3-functional-update-missing", "修改", "修改需要已生成的按主键读取操作（get）和能对应到主键的 update body 字段，条件不满足，修改控件不渲染。");
  const optionalGroups = [...new Set((create?.fields ?? []).map((field) => field.optionalGroup).filter(Boolean))];
  if (create && optionalGroups.length > 0) {
    const arrays = statementAppliesPlan(db.get(create.api.operation_id) ?? {})?.arrays ?? new Map();
    gap(
      "G3-functional-create-optional-rows",
      optionalGroups.join(", "),
      `新增表单的子表行 ${optionalGroups.join(", ")} 是可选行：Spec 的语句适用条件（applies_when）表明子表数组长度只观察到 ${[...arrays].map(([path, all]) => `${path}: ${JSON.stringify(all)}`).join("；")}。这些行整行留空 → 请求体省略该行；只填一部分 → 提示“该行字段需全部填写”且不发请求；行数不超过观察到的最大长度（其它长度后端返回 501 NOT_PROVEN）。修改表单仍只回填/修改第 1 行。`,
      "新增的子表行数限于观察到的长度集合；更多行不支持。",
      "spec-analyzer / collector（补采更多行数）",
    );
  }
  if (updateFinal) {
    const childPaths = updateFinal.fields.filter((field) => field.path && !childBackfilled.has(field.name)).map((field) => field.name);
    if (children.length > 0) {
      gap(
        "G3-functional-update-child-backfill",
        children.map((child) => child.path).join(", "),
        `修改表单的子表字段（${[...childBackfilled].join(", ")}）在编辑时由子表读取操作回填：${children.map((child) => `${child.path}?${child.param}=<行主键>（${child.array ? "数组响应只取第 1 条 [0]" : "单对象响应"}）`).join("；")}。依据：create 操作里子表 INSERT 的外键列由主 INSERT 生成键填充（推导，不是证明），所以该读取的参数值取主表行主键，返回字段按数据库列对应到叶子。读取失败、数组为空或字段缺失时对应叶子保持空，仍可手工填写。`,
        "页面只支持子表数组下标 [0]：子表有多行时只能回填并修改第 1 行；父子外键关系来自 Spec 的推导而非 DDL 外键。",
        "spec-analyzer（外键证据）/ code-generator",
      );
    }
    if (childPaths.length > 0) {
      gap(
        "G3-functional-update-child-ids-manual",
        childPaths.join(", "),
        `修改的请求体含子表嵌套字段（${childPaths.join(", ")}），其中有子表主键/外键（如 .id、.studentId）。这些值只能由子表读取操作回填，但 Spec 没有已生成的子表读取路由（读取操作缺数据库绑定或未生成），页面拿不到；修改表单把这些字段列为必填输入，标签注明“需手工提供”，不编造值。`,
        "修改子表时用户必须手工填写子表标识；填错的值会按路由原样写入/定位（后端不校验归属）。",
        "spec-analyzer（子表读取操作的数据库绑定）/ code-generator",
      );
    }
  }
  if (!getApi && bestReads.length === 0) gap("G3-functional-get-missing", "按主键读取", "没有已生成的单对象读取操作，修改前不能取回当前值，修改控件不渲染。");
  if (!writeApis.remove) gap("G3-functional-delete-missing", "删除", "没有已生成的单条 delete 操作，删除控件不渲染。");
  else if (!remove && canWrite(writeApis.remove)) gap("G3-functional-delete-missing", "删除", "delete 操作的 id 参数无法对应到列表主键，删除控件不渲染。");
  if (!writeApis.batch) {
    gap("G3-functional-batch-delete-missing", "批量删除", "没有已生成的批量删除操作（delete-list），行首复选框和批量删除按钮不渲染。", "页面没有批量删除功能。", "spec-analyzer（批量删除操作 Spec）/ code-generator");
  }
  if (writeApis.batch && !batch && canWrite(writeApis.batch.api)) {
    gap("G3-functional-batch-delete-missing", "批量删除", "批量删除操作的主键无法对应到列表字段，行首复选框和批量删除按钮不渲染。", "页面没有批量删除功能。");
  }
  const anyWrite = Boolean(create || updateFinal || remove || batch);
  if (anyWrite && sessionName && sessionValue !== undefined) {
    gap(
      "G3-functional-session-config",
      sessionName,
      `写操作携带的会话头 ${sessionName} 是架构输入 frontend.request_headers 里的配置值，不是登录用户；页面没有登录或认证。`,
      "写入 creator/updater 的是配置值。",
      "项目组架构（认证方案）",
    );
  }
  gap(
    "G3-functional-failure-feedback",
    "失败反馈",
    "失败只显示 “HTTP <状态>：<响应体原文前 200 字>”。Spec 没有观察失败路径的业务文案（NOT_PROVEN），不编造。",
    "失败提示是技术文本。",
    "collector（补采失败路径）/ spec-analyzer",
  );

  const config = {
    routePath,
    headers: requestHeaders,
    sessionHeader: anyWrite && sessionName ? { name: sessionName, value: sessionValue } : null,
    list: paged ? { path: unfiltered.path_template, pageParam, sizeParam, pageSize, firstPage, hasTotal } : { path: unfiltered.path_template },
    columns,
    pkField: pkListField,
    shapes: shapes.map((entry) => [...entry].sort()),
    filters: filterDefs,
    get: getApi && getPk.param ? { path: getApi.path_template, param: getPk.param, fields: [...getFieldNames] } : null,
    create: create && { path: create.api.path_template, fields: create.fields },
    update: updateFinal && { path: updateFinal.api.path_template, method: updateFinal.api.method, idField: updateFinal.idField, fields: updateFinal.fields, ...(children.length > 0 ? { children: children.map(({ path, param, array, fields: childFields }) => ({ path, param, array, fields: childFields })) } : {}) },
    remove: remove && { path: remove.api.path_template, param: remove.param },
    batch: batch && { path: batch.api.path_template, param: batch.param, separator: batch.separator },
  };
  // 从表子页面：关联参数固定取页面地址上的值；主页面：每行带一个“查看从表”的链接（只在检测到主从关联时出现）。
  if (scope) config.pinned = { name: scope.linkParam };
  if (detailLink) config.detailLink = detailLink;
  const controls = paged ? ["search", "reset", "page-prev", "page-next", "page-input"] : ["search", "reset"];
  if (config.create) controls.push("create", "create-submit");
  if (config.update) controls.push("edit", "edit-submit");
  if (config.remove) controls.push("delete");
  if (config.batch) controls.push("batch-delete");

  return {
    source: renderSource(config),
    deviations,
    driving_operation: unfiltered.operation_id,
    data_endpoint: paged ? `${unfiltered.path_template}?${pageParam}=${firstPage}&${sizeParam}=${pageSize}` : unfiltered.path_template,
    request_headers: requestHeaders,
    controls,
    config,
    refusal: null,
  };
}

/**
 * 页面里的嵌套请求体构造（仅当表单含展平路径叶子时才内联进页面）。纯函数、无 React 依赖：
 * 测试与验证脚本用 node:module 的 stripTypeScriptTypes 去掉类型后直接执行同一份源码。
 */
const NESTED_BODY_HELPERS_BASE = `type Segment = string | number;
type BodyField = { name: string; kind: string; sendAs: string; path?: Segment[] };

/** 把叶子值写到路径上：段是数字 → 数组下标（沿途缺失则建数组），否则对象键（沿途缺失则建对象）。 */
function setAtPath(root: Record<string, unknown>, path: Segment[], value: unknown): void {
  let current: any = root;
  for (let index = 0; index < path.length; index += 1) {
    const segment = path[index];
    if (index === path.length - 1) {
      current[segment] = value;
      return;
    }
    if (current[segment] === undefined || current[segment] === null) current[segment] = typeof path[index + 1] === "number" ? [] : {};
    current = current[segment];
  }
}

function valueAtPath(root: unknown, path: Segment[]): unknown {
  let current: any = root;
  for (const segment of path) {
    if (current === null || typeof current !== "object") return undefined;
    current = current[segment];
  }
  return current;
}

/** 按字段表构造请求体：有 path 的字段按路径写入嵌套结构，没有的按字段名写顶层键。 */
function buildRequestBody(fields: BodyField[], values: Record<string, string>): { body: Record<string, unknown> } | { error: string } {
  const body: Record<string, unknown> = {};
  for (const field of fields) {
    const raw = values[field.name] ?? "";
    if (raw.trim() === "") return { error: \`字段 \${field.name} 不能为空\` };
    let value: unknown;
    if (field.kind === "datetime") {
      const ms = new Date(raw).getTime();
      if (Number.isNaN(ms)) return { error: \`字段 \${field.name} 不是有效的日期时间\` };
      value = field.sendAs === "string" ? String(ms) : ms;
    } else if (field.kind === "number") {
      const parsed = Number(raw);
      if (!Number.isFinite(parsed)) return { error: \`字段 \${field.name} 不是有效数字\` };
      value = parsed;
    } else {
      value = raw;
    }
    setAtPath(body, field.path ?? [field.name], value);
  }
  return { body };
}
`;

export const NESTED_BODY_HELPERS_SOURCE = NESTED_BODY_HELPERS_BASE;

/**
 * 含可选行（optionalGroup，下标 > 0 的子表行）的版本：整行字段都留空 → 省略该行；只填一部分 → 提示整行需全部填写；
 * 第 k 行有内容而第 k-1 行（k-1 >= 1）整行为空 → 提示，避免请求体数组出现空洞。
 */
export const NESTED_BODY_HELPERS_OPTIONAL_SOURCE = NESTED_BODY_HELPERS_BASE
  .replace("path?: Segment[] };", "path?: Segment[]; optionalGroup?: string };")
  .replace(
    "  const body: Record<string, unknown> = {};\n  for (const field of fields) {\n",
    `  const body: Record<string, unknown> = {};
  const skipped = new Set<string>();
  const groups = new Map<string, BodyField[]>();
  for (const field of fields) {
    if (field.optionalGroup) groups.set(field.optionalGroup, [...(groups.get(field.optionalGroup) ?? []), field]);
  }
  for (const [group, members] of groups) {
    const filled = members.filter((member) => (values[member.name] ?? "").trim() !== "").length;
    if (filled === 0) skipped.add(group);
    else if (filled < members.length) return { error: \`\${group} 该行字段需全部填写（或整行留空）\` };
  }
  for (const group of groups.keys()) {
    const match = /^(.*)\\[(\\d+)\\]$/.exec(group);
    if (match && !skipped.has(group) && Number(match[2]) > 1 && skipped.has(\`\${match[1]}[\${Number(match[2]) - 1}]\`)) {
      return { error: \`\${group} 已填写，但前一行为空；请按顺序填写\` };
    }
  }
  for (const field of fields) {
    if (field.optionalGroup && skipped.has(field.optionalGroup)) continue;
`,
  );

/** 含布尔字段（boolean_to_bit）时，在“不能为空”检查之前先把字符串 "true"/其它转成 JSON 布尔；没有布尔字段时原样返回。 */
function withBooleanBody(source, hasBoolean) {
  if (!hasBoolean) return source;
  const marker = '    const raw = values[field.name] ?? "";\n    if (raw.trim() === "")';
  if (!source.includes(marker)) throw new Error("withBooleanBody: 找不到 buildRequestBody 的空值检查位置");
  return source.replace(
    marker,
    '    if (field.kind === "boolean") {\n      setAtPath(body, field.path ?? [field.name], values[field.name] === "true");\n      continue;\n    }\n' + marker,
  );
}

function renderSource(config) {
  const j = (value) => JSON.stringify(value);
  const nested = [config.create, config.update].some((entry) => entry?.fields.some((field) => field.path));
  const optionalRows = [config.create, config.update].some((entry) => entry?.fields.some((field) => field.optionalGroup));
  const hasBoolean = [config.create, config.update].some((entry) => entry?.fields.some((field) => field.kind === "boolean"));
  const hasAllowEmpty = [config.create, config.update].some((entry) => entry?.fields.some((field) => field.allowEmpty));
  const hasEdit = Boolean(config.update);
  const hasChildren = Boolean(config.update?.children?.length);
  const hasCreate = Boolean(config.create);
  const hasForm = hasCreate || hasEdit;
  const hasDelete = Boolean(config.remove);
  const hasBatch = Boolean(config.batch);
  const hasWrite = hasForm || hasDelete || hasBatch;
  const paged = config.list.pageParam !== undefined;
  const pinned = config.pinned ?? null;
  const detailLink = config.detailLink ?? null;
  return `"use client";
// GENERATED from this run's Spec package by @baseline/code-generator（frontend.mode = functional）。
// 功能性页面：由已生成的后端操作派生，不求页面效果还原。不要手改 —— 需要修改请改 Spec/架构输入并重新生成。
import { useCallback, useEffect, useState } from "react";

type Row = Record<string, unknown>;
type Field = { name: string; label: string; kind: string; sendAs: string${nested ? "; path?: (string | number)[]" : ""}${optionalRows ? "; optionalGroup?: string" : ""}${hasAllowEmpty ? "; allowEmpty?: boolean" : ""} };
type Filter = { name: string; kind: string; count: number; options: string[] };
type Config = {
  list: ${paged ? "{ path: string; pageParam: string; sizeParam: string; pageSize: number; firstPage: number; hasTotal: boolean }" : "{ path: string }"};
  columns: { field: string; label: string; kind: string }[];
  pkField: string | null;
  shapes: string[][];
  filters: Filter[];
  get: { path: string; param: string; fields: string[] } | null;
  create: { path: string; fields: Field[] } | null;
  update: { path: string; method: string; idField: string; fields: Field[]${hasChildren ? "; children?: { path: string; param: string; array: boolean; fields: { name: string; key: string }[] }[]" : ""} } | null;
  remove: { path: string; param: string } | null;
  batch: { path: string; param: string; separator: string } | null;${pinned ? "\n  pinned: { name: string };" : ""}${detailLink ? "\n  detailLink: { route: string; field: string; param: string; label: string };" : ""}
};

const CONFIG: Config = ${j({
    list: config.list,
    columns: config.columns,
    pkField: config.pkField,
    shapes: config.shapes,
    filters: config.filters,
    get: config.get,
    create: config.create,
    update: config.update,
    remove: config.remove,
    batch: config.batch,
    ...(pinned ? { pinned } : {}),
    ...(detailLink ? { detailLink } : {}),
  })};
// 请求头：Spec 观察到的 header 绑定默认值（不是登录态）；写操作的会话头是架构输入里的配置值（不是登录用户）。
const HEADERS: Record<string, string> = ${j(config.headers)};
${config.sessionHeader ? `const SESSION_HEADERS: Record<string, string> = ${j({ [config.sessionHeader.name]: config.sessionHeader.value })};` : "const SESSION_HEADERS: Record<string, string> = {};"}

const pad = (value: number) => String(value).padStart(2, "0");
/** epoch 毫秒 → 本地时间字符串 */
function formatMs(value: unknown): string {
  if (value === null || value === undefined || value === "") return "";
  const date = new Date(Number(value));
  if (Number.isNaN(date.getTime())) return String(value);
  return \`\${date.getFullYear()}-\${pad(date.getMonth() + 1)}-\${pad(date.getDate())} \${pad(date.getHours())}:\${pad(date.getMinutes())}:\${pad(date.getSeconds())}\`;
}
function toLocalInput(value: unknown): string {
  const text = formatMs(value);
  return text === "" ? "" : text.replace(" ", "T");
}

async function describeFailure(response: Response): Promise<string> {
  const text = await response.text().catch(() => "");
  return \`HTTP \${response.status}：\${text.slice(0, 200)}\`;
}
${pinned ? `
/** 从表子页面：关联参数的值取自页面地址（主页面行链接带入）；没有时不发列表请求。 */
function pinnedValue(): string {
  if (typeof window === "undefined") return "";
  return new URLSearchParams(window.location.search).get(CONFIG.pinned.name) ?? "";
}
` : ""}${nested ? `
${withBooleanBody(optionalRows ? NESTED_BODY_HELPERS_OPTIONAL_SOURCE : NESTED_BODY_HELPERS_SOURCE, hasBoolean)}` : ""}
export default function Page() {
  const [rows, setRows] = useState<Row[]>([]);
${paged ? `  const [total, setTotal] = useState<number | null>(null);
  const [page, setPage] = useState<number>(CONFIG.list.firstPage);
` : ""}  const [draft, setDraft] = useState<Record<string, string[]>>({});
  const [applied, setApplied] = useState<Record<string, string[]>>(${pinned ? "() => ({ [CONFIG.pinned.name]: [pinnedValue()] })" : "{}"});
  const [message, setMessage] = useState<string | null>(null);
${hasForm ? `  const [form, setForm] = useState<{ mode: "create" | "edit"; id?: unknown; values: Record<string, string> } | null>(null);` : ""}
${hasBatch ? `  const [selected, setSelected] = useState<string[]>([]);` : ""}

  const load = useCallback(async (${paged ? "targetPage: number, " : ""}filters: Record<string, string[]>) => {
${pinned ? `    if (!(filters[CONFIG.pinned.name] ?? [""])[0]) {
      setMessage(\`请从主页面选择一行（地址里缺少 \${CONFIG.pinned.name}）\`);
      setRows([]);
      return;
    }
` : ""}    const params = new URLSearchParams();
${paged ? `    params.set(CONFIG.list.pageParam, String(targetPage));
    params.set(CONFIG.list.sizeParam, String(CONFIG.list.pageSize));
` : ""}    for (const [name, values] of Object.entries(filters)) for (const value of values) params.append(name, value);
    try {
      const response = await fetch(${paged ? "\`\${CONFIG.list.path}?\${params.toString()}\`" : "`${CONFIG.list.path}${params.size > 0 ? `?${params.toString()}` : \"\"}`"}, { headers: { accept: "application/json", ...HEADERS } });
      if (!response.ok) {
        setMessage(await describeFailure(response));
        setRows([]);
        return;
      }
${paged ? `      const body = (await response.json()) as { data?: { list?: Row[]; total?: number } };
      setRows(body.data?.list ?? []);
      setTotal(typeof body.data?.total === "number" ? body.data.total : null);` : `      const body = (await response.json()) as { data?: Row[] };
      setRows(Array.isArray(body.data) ? body.data : []);`}
      setMessage(null);
    } catch (caught) {
      setMessage(String(caught instanceof Error ? caught.message : caught));
      setRows([]);
    }
  }, []);

  useEffect(() => {
    void load(${paged ? "page, " : ""}applied);
  }, [load, ${paged ? "page, " : ""}applied]);

  const reload = () => load(${paged ? "page, " : ""}applied);

  /** 查询：参数名集合必须与某个已生成形状完全一致，否则不发请求。 */
  function search() {
    const filled: Record<string, string[]> = {};
    for (const filter of CONFIG.filters) {
      const values = (draft[filter.name] ?? []).map((value) => value.trim());
      if (values.every((value) => value === "")) continue;
      if (values.length !== filter.count || values.some((value) => value === "")) {
        setMessage(\`查询项 \${filter.name} 需要填写 \${filter.count} 个值\`);
        return;
      }
      filled[filter.name] = values;
    }
${pinned ? `    filled[CONFIG.pinned.name] = [pinnedValue()];
` : ""}    const key = Object.keys(filled).sort().join(",");
    if (!CONFIG.shapes.some((shape) => shape.join(",") === key)) {
      setMessage(\`没有与查询条件（\${key === "" ? "空" : key}）对应的已生成请求形状，未发送请求\`);
      return;
    }
    setMessage(null);
${paged ? `    setPage(CONFIG.list.firstPage);
` : ""}    setApplied(filled);
  }

  function reset() {
    setDraft({});
    setApplied(${pinned ? "{ [CONFIG.pinned.name]: [pinnedValue()] }" : "{}"});
    setMessage(null);
${paged ? `    setPage(CONFIG.list.firstPage);
` : ""}  }
${paged ? `
  const lastPage = total === null ? null : Math.max(CONFIG.list.firstPage, CONFIG.list.firstPage + Math.ceil(total / CONFIG.list.pageSize) - 1);
` : ""}${hasWrite ? `
  async function write(method: string, url: string, body?: unknown): Promise<boolean> {
    try {
      const response = await fetch(url, {
        method,
        headers: { accept: "application/json", ...(body === undefined ? {} : { "content-type": "application/json" }), ...HEADERS, ...SESSION_HEADERS },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      if (!response.ok) {
        setMessage(await describeFailure(response));
        return false;
      }
      setMessage(null);
      return true;
    } catch (caught) {
      setMessage(String(caught instanceof Error ? caught.message : caught));
      return false;
    }
  }
` : ""}
${hasForm ? (nested ? `
  function buildBody(fields: { name: string; kind: string; sendAs: string; path?: (string | number)[]${optionalRows ? "; optionalGroup?: string" : ""} }[], values: Record<string, string>): Record<string, unknown> | null {
    const result = buildRequestBody(fields, values);
    if ("error" in result) {
      setMessage(result.error);
      return null;
    }
    return result.body;
  }
` : `
  function buildBody(fields: { name: string; kind: string; sendAs: string${hasAllowEmpty ? "; allowEmpty?: boolean" : ""} }[], values: Record<string, string>): Record<string, unknown> | null {
    const body: Record<string, unknown> = {};
    for (const field of fields) {
${hasBoolean ? `      if (field.kind === "boolean") {
        body[field.name] = values[field.name] === "true";
        continue;
      }
` : ""}      const raw = values[field.name] ?? "";
      if (raw.trim() === ""${hasAllowEmpty ? " && !field.allowEmpty" : ""}) {
        setMessage(\`字段 \${field.name} 不能为空\`);
        return null;
      }
      if (field.kind === "datetime") {
        const ms = new Date(raw).getTime();
        if (Number.isNaN(ms)) {
          setMessage(\`字段 \${field.name} 不是有效的日期时间\`);
          return null;
        }
        body[field.name] = field.sendAs === "string" ? String(ms) : ms;
      } else if (field.kind === "number") {
        const value = Number(raw);
        if (!Number.isFinite(value)) {
          setMessage(\`字段 \${field.name} 不是有效数字\`);
          return null;
        }
        body[field.name] = value;
      } else {
        body[field.name] = raw;
      }
    }
    return body;
  }
`) : ""}
${hasCreate ? `
  async function submitCreate() {
    if (form === null || !CONFIG.create) return;
    const body = buildBody(CONFIG.create.fields, form.values);
    if (body === null) return;
    if (await write("POST", CONFIG.create.path, body)) {
      setForm(null);
      await reload();
    }
  }
` : ""}
${hasEdit ? `
  async function startEdit(row: Row) {
    if (!CONFIG.get || !CONFIG.update || !CONFIG.pkField) return;
    const id = row[CONFIG.pkField];
    try {
      const response = await fetch(\`\${CONFIG.get.path}?\${CONFIG.get.param}=\${encodeURIComponent(String(id))}\`, { headers: { accept: "application/json", ...HEADERS } });
      if (!response.ok) {
        setMessage(await describeFailure(response));
        return;
      }
      const body = (await response.json()) as { data?: Row };
      const values: Record<string, string> = {};
      for (const field of CONFIG.update.fields) {
        const value = ${nested ? "field.path ? valueAtPath(body.data, field.path) : body.data?.[field.name]" : "body.data?.[field.name]"};
${hasBoolean ? `        if (field.kind === "boolean") {
          values[field.name] = value === true || value === 1 || value === "1" || value === "true" ? "true" : "false";
          continue;
        }
` : ""}        values[field.name] = field.kind === "datetime" ? toLocalInput(value) : value === null || value === undefined ? "" : String(value);
      }
${hasChildren ? `      // 子表读取回填：参数值是行主键；数组响应只取 [0]；读取失败/为空 → 该叶子保持空（可手工填）。
      for (const child of CONFIG.update.children ?? []) {
        try {
          const childResponse = await fetch(\`\${child.path}?\${child.param}=\${encodeURIComponent(String(id))}\`, { headers: { accept: "application/json", ...HEADERS } });
          if (!childResponse.ok) continue;
          const childBody = (await childResponse.json()) as { data?: unknown };
          const record = (child.array ? (Array.isArray(childBody.data) ? childBody.data[0] : undefined) : childBody.data) as Row | null | undefined;
          if (!record) continue;
          for (const leaf of child.fields) {
            const value = record[leaf.key];
            if (value === null || value === undefined) continue;
            const kind = CONFIG.update.fields.find((entry) => entry.name === leaf.name)?.kind;
            values[leaf.name] = kind === "datetime" ? toLocalInput(value) : String(value);
          }
        } catch {
          // 子表读取失败：这些叶子保持空，用户可手工填写
        }
      }
` : ""}      setMessage(null);
      setForm({ mode: "edit", id, values });
    } catch (caught) {
      setMessage(String(caught instanceof Error ? caught.message : caught));
    }
  }

  async function submitEdit() {
    if (form === null || !CONFIG.update) return;
    const body = buildBody(CONFIG.update.fields, form.values);
    if (body === null) return;
    body[CONFIG.update.idField] = form.id;
    if (await write(CONFIG.update.method, CONFIG.update.path, body)) {
      setForm(null);
      await reload();
    }
  }
` : ""}
${hasDelete ? `
  async function removeRow(row: Row) {
    if (!CONFIG.remove || !CONFIG.pkField) return;
    if (!window.confirm("确认删除？")) return;
    if (await write("DELETE", \`\${CONFIG.remove.path}?\${CONFIG.remove.param}=\${encodeURIComponent(String(row[CONFIG.pkField]))}\`)) await reload();
  }
` : ""}
${hasBatch ? `
  async function removeSelected() {
    if (!CONFIG.batch || selected.length === 0) return;
    if (!window.confirm("确认批量删除？")) return;
    if (await write("DELETE", \`\${CONFIG.batch.path}?\${CONFIG.batch.param}=\${selected.map(encodeURIComponent).join(CONFIG.batch.separator)}\`)) {
      setSelected([]);
      await reload();
    }
  }
` : ""}
  return (
    <main data-generated-page=${j(config.routePath)} data-mode="functional">${pinned ? `
      <div data-testid="pinned">{CONFIG.pinned.name} = {applied[CONFIG.pinned.name]?.[0] ?? ""}</div>` : ""}
      <form data-testid="query-form" onSubmit={(event) => { event.preventDefault(); search(); }}>
        {CONFIG.filters.map((filter) => (
          <label key={filter.name} style={{ marginRight: 8 }}>
            {filter.name}
            {filter.kind === "select" ? (
              <select data-filter={filter.name} value={draft[filter.name]?.[0] ?? ""} onChange={(event) => setDraft({ ...draft, [filter.name]: [event.target.value] })}>
                <option value="" />
                {filter.options.map((option) => <option key={option} value={option}>{option}</option>)}
              </select>
            ) : (
              Array.from({ length: filter.count }, (_, index) => (
                <input
                  key={index}
                  data-filter={filter.name}
                  data-filter-index={index}
                  type={filter.kind === "number" ? "number" : "text"}
                  placeholder={filter.kind === "multi" ? "YYYY-MM-DD HH:mm:ss" : ""}
                  value={draft[filter.name]?.[index] ?? ""}
                  onChange={(event) => {
                    const next = [...(draft[filter.name] ?? Array.from({ length: filter.count }, () => ""))];
                    next[index] = event.target.value;
                    setDraft({ ...draft, [filter.name]: next });
                  }}
                />
              ))
            )}
          </label>
        ))}
        <button type="submit" data-testid="search" data-action="search">查询</button>
        <button type="button" data-testid="reset" data-action="reset" onClick={reset}>重置</button>
${hasCreate ? `        <button type="button" data-testid="create" data-action="create" onClick={() => setForm({ mode: "create", values: ${pinned ? "{ [CONFIG.pinned.name]: pinnedValue() }" : "{}"} })}>新增</button>` : ""}
${hasBatch ? `        <button type="button" data-testid="batch-delete" data-action="batch-delete" onClick={() => void removeSelected()} disabled={selected.length === 0}>批量删除</button>` : ""}
      </form>
      {message === null ? null : <div data-testid="message" data-error="">{message}</div>}
${hasForm ? `      {form === null ? null : (
        <form data-testid={form.mode === "create" ? "create-form" : "edit-form"} onSubmit={(event) => { event.preventDefault(); void (form.mode === "create" ? ${hasCreate ? "submitCreate()" : "Promise.resolve()"} : ${hasEdit ? "submitEdit()" : "Promise.resolve()"}); }}>
          {(form.mode === "create" ? ${hasCreate ? "CONFIG.create!.fields" : "[]"} : ${hasEdit ? "CONFIG.update!.fields" : "[]"}).map((field) => (
            <label key={field.name} style={{ display: "block" }}>
              {field.label}
              {${hasBoolean ? `field.kind === "boolean" ? (
                <input data-field-input={field.name} type="checkbox" checked={form.values[field.name] === "true"} onChange={(event) => setForm({ ...form, values: { ...form.values, [field.name]: event.target.checked ? "true" : "false" } })} />
              ) : ` : ""}field.kind === "textarea" ? (
                <textarea data-field-input={field.name} value={form.values[field.name] ?? ""} onChange={(event) => setForm({ ...form, values: { ...form.values, [field.name]: event.target.value } })} />
              ) : (
                <input
                  data-field-input={field.name}
                  type={field.kind === "datetime" ? "datetime-local" : field.kind === "number" ? "number" : "text"}
                  step={field.kind === "datetime" ? 1 : undefined}
                  value={form.values[field.name] ?? ""}
                  onChange={(event) => setForm({ ...form, values: { ...form.values, [field.name]: event.target.value } })}
                />
              )}
            </label>
          ))}
          <button type="submit" data-testid={form.mode === "create" ? "create-submit" : "edit-submit"} data-action={form.mode === "create" ? "create-submit" : "edit-submit"}>提交</button>
          <button type="button" data-action="form-cancel" onClick={() => setForm(null)}>取消</button>
        </form>
      )}` : ""}
      <table data-testid="table">
        <thead>
          <tr>
${hasBatch ? `            <th />` : ""}
            {CONFIG.columns.map((column) => <th key={column.field} data-column={column.field}>{column.label}</th>)}
${hasEdit || hasDelete ? `            <th data-column="__actions" />` : ""}${detailLink ? `
            <th data-column="__detail" />` : ""}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex} data-row="" data-pk={CONFIG.pkField ? String(row[CONFIG.pkField] ?? "") : undefined}>
${hasBatch ? `              <td><input type="checkbox" data-testid="row-select" data-action="select-row" checked={selected.includes(String(row[CONFIG.pkField!]))} onChange={(event) => setSelected(event.target.checked ? [...selected, String(row[CONFIG.pkField!])] : selected.filter((id) => id !== String(row[CONFIG.pkField!])))} /></td>` : ""}
              {CONFIG.columns.map((column) => (
                <td key={column.field} data-field={column.field}>{column.kind === "datetime" ? formatMs(row[column.field]) : String(row[column.field] ?? "")}</td>
              ))}
${hasEdit || hasDelete ? `              <td>
${hasEdit ? `                <button type="button" data-testid="edit" data-action="edit" onClick={() => void startEdit(row)}>修改</button>` : ""}
${hasDelete ? `                <button type="button" data-testid="delete" data-action="delete" onClick={() => void removeRow(row)}>删除</button>` : ""}
              </td>` : ""}${detailLink ? `
              <td><a data-testid="detail-link" data-action="detail" href={\`\${CONFIG.detailLink.route}?\${CONFIG.detailLink.param}=\${encodeURIComponent(String(row[CONFIG.detailLink.field] ?? ""))}\`}>{CONFIG.detailLink.label}</a></td>` : ""}
            </tr>
          ))}
        </tbody>
      </table>
${paged ? `      <div data-testid="pager">
        <button type="button" data-testid="page-prev" data-action="page-prev" disabled={page <= CONFIG.list.firstPage} onClick={() => setPage(page - 1)}>上一页</button>
        <input data-testid="page-input" type="number" min={CONFIG.list.firstPage} value={page} onChange={(event) => { const next = Number(event.target.value); if (Number.isInteger(next) && next >= CONFIG.list.firstPage) setPage(next); }} />
        <button type="button" data-testid="page-next" data-action="page-next" disabled={lastPage !== null ? page >= lastPage : rows.length < CONFIG.list.pageSize} onClick={() => setPage(page + 1)}>下一页</button>
        <span data-testid="total">{total === null ? "" : \`共 \${total} 条\`}</span>
      </div>
` : ""}    </main>
  );
}
`;
}

/**
 * 主从关联检测（DERIVED，按取值相等）：另一个路径的分页列表（读另一张表）有一种请求形状只带一个等值查询参数 P，
 * 而 P 观察到的取值出现在主列表响应样本某个字段 F 的行值里，且这样的 (路径, P, F) 恰好一组 → 认作“主行 F → 从表查询 P”的关联。
 * 依据只来自本 Spec 包（api-operations 的参数取值、主列表的响应样本、数据库契约）；不是外键证明。没有或不唯一 → null。
 */
export function detectDetailLink({ apiOperations, databaseOperations, implementedOperationIds, mainOperationId, readSample }) {
  const implemented = new Set(implementedOperationIds);
  const db = new Map(databaseOperations.map((operation) => [operation.operation_id, operation]));
  const apis = apiOperations.filter((operation) => implemented.has(operation.operation_id));
  const main = apis.find((api) => api.operation_id === mainOperationId);
  if (!main) return null;
  const query = (api) => (api.request?.parameters ?? []).filter((parameter) => parameter.source === "query");
  const paging = (parameter) => parameter.behavior === "pagination_page" || parameter.behavior === "pagination_size";
  const isPagedList = (api) => api.method === "GET" && query(api).some((p) => p.behavior === "pagination_page") && query(api).some((p) => p.behavior === "pagination_size") && db.get(api.operation_id)?.response_envelope?.data_path === "data.list";
  const mainTable = readTableOf(db.get(main.operation_id));
  const mainRows = [];
  for (const api of apis.filter((entry) => entry.method === main.method && entry.path_template === main.path_template)) {
    const sample = api.response?.sample_ref ? readSample(api.response.sample_ref) : null;
    for (const row of sample?.data?.list ?? []) if (row && typeof row === "object") mainRows.push(row);
  }
  if (mainRows.length === 0) return null;
  const found = [];
  for (const api of apis.filter((entry) => isPagedList(entry) && entry.path_template !== main.path_template)) {
    const dbOperation = db.get(api.operation_id);
    if (!dbOperation || readTableOf(dbOperation) === mainTable) continue;
    const extra = query(api).filter((parameter) => !paging(parameter));
    if (extra.length !== 1) continue;
    const parameter = extra[0];
    const binding = (dbOperation.parameter_bindings ?? []).find((entry) => entry.source === "query" && entry.source_path === parameter.name);
    if (!binding || binding.transform) continue;
    const examples = new Set((parameter.examples ?? [parameter.example]).filter((value) => value !== null && value !== undefined && String(value) !== "").map(String));
    const fields = new Set();
    for (const row of mainRows) for (const [field, value] of Object.entries(row)) if (value !== null && value !== undefined && examples.has(String(value))) fields.add(field);
    for (const field of fields) if (!found.some((entry) => entry.pathTemplate === api.path_template && entry.linkParam === parameter.name && entry.field === field)) found.push({ pathTemplate: api.path_template, linkParam: parameter.name, field, operationId: api.operation_id });
  }
  return found.length === 1 ? found[0] : null;
}
