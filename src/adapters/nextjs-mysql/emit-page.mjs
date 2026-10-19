/**
 * 前端页面生成（G3）。
 *
 * 迁移来源：ai-website-cloner-baseline 的 clone Skill Phase 3 / Phase 4 Stage B
 *   「按组件 Spec 实现真实布局与状态、数据绑定按 API 契约」这套要求。
 *   旧项目这部分**没有可复用脚本** —— 它是 Agent 流程。本文件是把那套要求
 *   实现成确定性生成器的第一版。
 *
 * ---- 这个生成器只做有证据的事 ----
 * 1. 结构：区域树由**实测矩形的包含关系**推出（最小包含者为父），
 *    不猜语义层级；每个区域用它自己观察到的 tag 渲染。
 * 2. 样式：只写 `computed_style` 里实测到的那几个属性 + 实测矩形尺寸。
 *    没实测到的属性一律不写 —— 不补"看起来合理"的默认值。
 * 3. 文案：`data_binding.bound === true` 的按数据渲染；其余**逐字**渲染原文。
 * 4. 重复结构：只有 `repeating_structure.is_repeating === true`（同一数组路径
 *    在多行上被证明）才用 `.map()`；否则老老实实渲染观察到的那一份。
 * 5. 交互：只接 `behaviors.json` 里**实际观察到**的行为。没观察到的控件渲染成
 *    `data-behavior="unobserved"` 且不挂任何 handler —— 不编造点击效果。
 * 6. 每一处"观察到但没能力还原"的地方都进 `deviations`，由交接文档如实列出。
 */

function cssValue(value) {
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

/** 只把实测到的计算样式写出来；`normal` / 空值不写。 */
function styleObject(component) {
  const style = component.computed_style ?? {};
  const out = {};
  // 只搬运实测到的属性。顺序无关，缺的一律不写。
  const map = Object.fromEntries(
    [
      "display", "position", "top", "right", "bottom", "left", "zIndex",
      "flexDirection", "flexWrap", "alignItems", "justifyContent",
      "overflow", "overflowX", "overflowY", "boxSizing",
      "margin", "borderCollapse",
      "color", "backgroundColor", "borderRadius", "padding", "gap",
      "fontFamily", "fontSize", "fontWeight",
    ].map((name) => [name, name]),
  );
  for (const [source, target] of Object.entries(map)) {
    const value = cssValue(style[source]);
    if (!value || value === "normal") continue;
    // `auto` 的 offset 与 `static` 的 position 是默认值，写出来没有信息量。
    if (value === "auto" && ["top", "right", "bottom", "left"].includes(source)) continue;
    if (source === "position" && value === "static") continue;
    if (source === "zIndex" && value === "auto") continue;
    out[target] = value;
  }
  const borderWidth = cssValue(style.borderTopWidth);
  const borderStyle = cssValue(style.borderTopStyle);
  if (borderWidth && borderWidth !== "0px" && borderStyle && borderStyle !== "none") {
    out.border = `${borderWidth} ${borderStyle} ${cssValue(style.borderTopColor) ?? "currentColor"}`;
  }
  const borderBottomWidth = cssValue(style.borderBottomWidth);
  const borderBottomStyle = cssValue(style.borderBottomStyle);
  if (borderBottomWidth && borderBottomWidth !== "0px" && borderBottomStyle && borderBottomStyle !== "none") {
    out.borderBottom = `${borderBottomWidth} ${borderBottomStyle} ${cssValue(style.borderBottomColor) ?? "currentColor"}`;
  }
  // 固定定位的元素用实测矩形定位；其余只给宽高，让正常流决定位置。
  if (out.position === "fixed" || out.position === "absolute") {
    if (component.rect) {
      out.top = `${component.rect.y}px`;
      out.left = `${component.rect.x}px`;
    }
  }
  if (component.rect?.width) out.width = `${component.rect.width}px`;
  if (component.rect?.height) out.minHeight = `${component.rect.height}px`;
  return out;
}

function labelStyleObject(label) {
  const style = label.style ?? {};
  const out = {};
  for (const key of ["color", "fontSize", "lineHeight", "textAlign"]) {
    const value = cssValue(style[key]);
    if (value && value !== "normal") out[key] = value;
  }
  return out;
}

function jsx(value) {
  return JSON.stringify(String(value ?? ""));
}

/** 区域树：最小包含矩形为父。纯几何，不猜语义。 */
export function buildComponentTree(components) {
  const containers = components.filter((component) => component.is_dom_container && component.rect);
  const area = (rect) => rect.width * rect.height;
  const contains = (outer, inner) =>
    outer.x <= inner.x + 0.5 &&
    outer.y <= inner.y + 0.5 &&
    outer.x + outer.width >= inner.x + inner.width - 0.5 &&
    outer.y + outer.height >= inner.y + inner.height - 0.5;

  const parentOf = new Map();
  for (const child of containers) {
    let best = null;
    for (const candidate of containers) {
      if (candidate.component_id === child.component_id) continue;
      if (!contains(candidate.rect, child.rect)) continue;
      if (area(candidate.rect) <= area(child.rect)) continue;
      if (best === null || area(candidate.rect) < area(best.rect)) best = candidate;
    }
    parentOf.set(child.component_id, best?.component_id ?? null);
  }

  const childrenOf = new Map();
  for (const component of containers) childrenOf.set(component.component_id, []);
  const roots = [];
  for (const component of containers) {
    const parent = parentOf.get(component.component_id);
    if (parent === null) roots.push(component);
    else childrenOf.get(parent).push(component);
  }
  const byPosition = (left, right) => left.rect.y - right.rect.y || left.rect.x - right.rect.x;
  roots.sort(byPosition);
  for (const list of childrenOf.values()) list.sort(byPosition);
  return { roots, childrenOf, byId: new Map(containers.map((component) => [component.component_id, component])) };
}

/** 一个控件在 behaviors.json 里被观察到的行为。 */
function behaviorForControl(behaviors, componentId, controlIndex) {
  return (
    behaviors.find(
      (behavior) =>
        behavior.matched_component_id === componentId &&
        behavior.matched_control_index === controlIndex &&
        behavior.status === "ok",
    ) ?? null
  );
}

/**
 * R2-01：控件事件绑定到页面状态，而不是一律 reload 同一个固定 URL。
 * 只有能在 API 契约里证明对应参数（behavior=pagination_page / filter）时才接线；
 * 否则如实记偏差并不挂 handler。
 */
function classifyControl({ control, behavior, wiring }) {
  const label = `${control.accessible_name ?? ""} ${control.visible_text ?? ""}`;
  if (control.tag === "select" && control.name && wiring.filterParams.includes(control.name)) return "filter-select";
  if (!behavior) return null;
  if (/下一页|next/i.test(label)) return wiring.pageParam ? "page-next" : "page-next-unproven";
  if (/上一页|previous|prev/i.test(label)) return wiring.pageParam ? "page-prev" : "page-prev-unproven";
  if (/查询|搜索|search|query/i.test(label) && wiring.filterParams.length > 0) return "search";
  return "reload";
}

function renderControl({ control, component, behaviors, deviations, implementedOperations, assetMarkup, wiring }) {
  const behavior = behaviorForControl(behaviors, component.component_id, control.control_index);
  const triggered = (behavior?.triggered_operations ?? []).filter((id) => implementedOperations.has(id));
  const attributes = [
    control.type ? `type=${jsx(control.type)}` : null,
    control.name ? `name=${jsx(control.name)}` : null,
    control.disabled ? "disabled" : null,
    control.accessible_name && control.accessible_name_source !== "visible-text"
      ? `aria-label=${jsx(control.accessible_name)}`
      : null,
    `data-control-index="${control.control_index}"`,
  ].filter(Boolean);

  // 控件也用它自己实测到的计算样式 —— 主按钮的蓝底、禁用态的灰字都在这里。
  const controlStyle = {};
  for (const key of ["color", "backgroundColor", "borderRadius", "padding", "fontSize", "fontFamily", "cursor"]) {
    const value = cssValue(control.style?.[key]);
    if (value && value !== "normal") controlStyle[key] = value;
  }
  const borderWidth = cssValue(control.style?.borderTopWidth);
  const borderStyle = cssValue(control.style?.borderTopStyle);
  if (borderWidth && borderWidth !== "0px" && borderStyle && borderStyle !== "none") {
    controlStyle.border = `${borderWidth} ${borderStyle} ${cssValue(control.style?.borderTopColor) ?? "currentColor"}`;
  }
  if (control.rect?.width) controlStyle.minWidth = `${control.rect.width}px`;
  if (control.rect?.height) controlStyle.minHeight = `${control.rect.height}px`;
  if (Object.keys(controlStyle).length > 0) attributes.push(`style={${JSON.stringify(controlStyle)}}`);

  const role = classifyControl({ control, behavior, wiring });
  const selectObserved = role === "filter-select" && (behavior?.status === "ok" || wiring.observedFilterValues.has(control.name));
  const clickHandlers = {
    "page-next": "onClick={() => setPage((current) => current + 1)}",
    "page-prev": "onClick={() => setPage((current) => Math.max(FIRST_PAGE, current - 1))}",
    search: "onClick={() => { setPage(FIRST_PAGE); setApplied({ ...draft }); }}",
    reload: "onClick={() => void reload()}",
  };
  const wired =
    role === "filter-select"
      ? selectObserved
      : behavior && triggered.length > 0 && Object.hasOwn(clickHandlers, role ?? "");
  if (role === "filter-select" && wired) {
    attributes.push(
      `value={draft[${jsx(control.name)}] ?? ""}`,
      `onChange={(event) => setDraft((current) => ({ ...current, [${jsx(control.name)}]: event.target.value }))}`,
      `data-behavior=${jsx(behavior?.behavior_id ?? "filter-select")}`,
    );
  } else if (wired) {
    attributes.push(clickHandlers[role]);
    attributes.push(`data-behavior=${jsx(behavior.behavior_id)}`);
  } else {
    // 没有观察到的行为就不挂 handler。渲染出来是为了保真，不是为了假装能用。
    attributes.push('data-behavior="unobserved"');
    if (!control.disabled) {
      deviations.push({
        kind: "control_behavior_unobserved",
        component_id: component.component_id,
        control_index: control.control_index,
        control_identity: control.accessible_name ?? control.icon?.source ?? `<${control.tag}>`,
        note: role?.endsWith("-unproven")
          ? "该控件是翻页控件，但 API 契约里没有 behavior=pagination_page 的参数，无法证明翻页如何传参；不挂 handler，属于核心业务缺口。"
          : behavior
          ? "该控件的交互被观察到了，但它触发的操作没有被生成（Spec 拒绝了该操作），因此不挂 handler。"
          : "本次采集没有观察到该控件的交互效果，因此不生成任何点击行为 —— 不编造。",
      });
    }
  }

  const text = control.visible_text ?? "";
  // 图标资源：采集包里带回了内联 SVG 原文就原样渲染；没带回才记偏差。
  let iconMarkup = null;
  if (!text && control.icon_asset?.markup_ref) {
    iconMarkup = assetMarkup.get(control.icon_asset.markup_ref) ?? null;
  }
  if (!text && !iconMarkup && (control.icon || control.icon_asset)) {
    deviations.push({
      kind: "icon_asset_not_available",
      component_id: component.component_id,
      control_index: control.control_index,
      control_identity: control.accessible_name ?? `<${control.tag} 图标按钮>`,
      icon_source: control.icon,
      note: "采集包里没有这个控件的图标资源，页面上该按钮会是空的 —— 不用别的图标顶替。",
    });
  }
  if (control.tag === "select") {
    if (role !== "filter-select" || !wired) return `<select ${attributes.join(" ")} defaultValue="" />`;
    // 选项只来自观察：空值 = 未筛选（无筛选参数的操作已被观察）；其余为行为里实际选过的值。
    const observed = [...(wiring.observedFilterValues.get(control.name) ?? [])];
    deviations.push({
      kind: "select_option_labels_unresolved",
      component_id: component.component_id,
      control_index: control.control_index,
      note: "下拉选项的展示文案没有被逐项采集，选项文案用观察到的取值本身；未观察过的取值不生成。",
    });
    const options = [`<option value="">{""}</option>`, ...observed.map((value) => `<option value=${jsx(value)}>{${jsx(value)}}</option>`)];
    return `<select ${attributes.join(" ")}>${options.join("")}</select>`;
  }
  if (control.tag === "input") {
    const extra = control.placeholder ? ` placeholder=${jsx(control.placeholder)}` : "";
    return `<input ${attributes.join(" ")}${extra} defaultValue="" />`;
  }
  // 内联 SVG 用 dangerouslySetInnerHTML 原样写回 —— 它是采集到的**原始标记**，
  // 不是用户输入；改写它就不是还原了。
  const iconChild = iconMarkup
    ? ` dangerouslySetInnerHTML={{ __html: ${JSON.stringify(iconMarkup)} }}`
    : null;
  if (control.tag === "a") {
    return iconChild
      ? `<a ${attributes.join(" ")}${iconChild} />`
      : `<a ${attributes.join(" ")}>{${jsx(text)}}</a>`;
  }
  return iconChild
    ? `<button ${attributes.join(" ")}${iconChild} />`
    : `<button ${attributes.join(" ")}>{${jsx(text)}}</button>`;
}

function renderRepeating({ component, deviations }) {
  const structure = component.repeating_structure;
  const boundLabels = component.labels.filter((label) => label.data_binding.bound && label.data_binding.row_index !== null);
  // 列序不能用推导顺序 —— 要用**实测的横向位置**。同一字段的所有单元格取最小 x，
  // 按 x 排序就是目标页面上从左到右的真实列序。
  const columnX = new Map();
  for (const label of boundLabels) {
    const path = label.data_binding.target_json_path;
    const x = label.rect?.x ?? Number.MAX_SAFE_INTEGER;
    if (!columnX.has(path) || x < columnX.get(path)) columnX.set(path, x);
  }
  const fields = structure.fields
    .slice()
    .sort((left, right) => (columnX.get(left.target_json_path) ?? 1e9) - (columnX.get(right.target_json_path) ?? 1e9))
    .map((field) => field.field);
  // 每一行里没绑上的文案（例如由 status 派生出来的「草稿 / 已发布」）不能凭空生成。
  const unboundInRows = component.labels.filter(
    (label) => !label.data_binding.bound && label.data_binding.reason !== "no_matching_field_value",
  );
  for (const label of unboundInRows) {
    deviations.push({
      kind: "row_text_not_bound",
      component_id: component.component_id,
      text: label.text,
      reason: label.data_binding.reason,
      note: "该文案出现在重复行里但无法证明它来自哪个响应字段（可能是由字段派生的展示值），因此不生成。",
    });
  }
  const cellStyle = boundLabels[0] ? labelStyleObject(boundLabels[0]) : {};
  // 重复区域里的**静态**文案（表头那一行）必须照样渲染 —— 它们是观察到的原文，
  // 只是不来自数据。按实测 y 取最上面那一组，再按 x 排成一行。
  const staticLabels = component.labels.filter(
    (label) => !label.data_binding.bound && label.data_binding.reason === "no_matching_field_value" && label.rect,
  );
  // 表头只可能在区域顶部那一行：离区域顶边超过一行高度的未绑定文案是某一数据行里
  // 没能对上响应字段的单元格（例如格式化后的日期），不是表头 —— 把它当表头会把采集到的
  // 数据值写死在表头位置。
  const HEADER_BAND = 60;
  const topBand = component.rect ? (label) => label.rect.y - component.rect.y <= HEADER_BAND : () => true;
  const headerCandidates = staticLabels.filter(topBand);
  const dataCells = staticLabels.filter((label) => !topBand(label));
  const minY = headerCandidates.length > 0 ? Math.min(...headerCandidates.map((label) => label.rect.y)) : null;
  const headerLabels = headerCandidates
    .filter((label) => minY !== null && Math.abs(label.rect.y - minY) < 4)
    .sort((left, right) => left.rect.x - right.rect.x);
  // 表头列与数据列按**实测横向位置**对齐。有表头但没有可证明字段的那一列
  // （例如由 status 派生出来的"状态"列）留一个显式空单元格 ——
  // 这样列不会错位，缺口也一眼可见；比悄悄少一列诚实得多。
  const fieldColumns = structure.fields
    .map((field) => ({ field: field.field, x: columnX.get(field.target_json_path) ?? Number.MAX_SAFE_INTEGER }))
    .sort((left, right) => left.x - right.x);
  const usedFields = new Set();
  const columns = headerLabels.map((label) => {
    let best = null;
    for (const candidate of fieldColumns) {
      if (usedFields.has(candidate.field)) continue;
      const distance = Math.abs(candidate.x - label.rect.x);
      if (best === null || distance < best.distance) best = { ...candidate, distance };
    }
    // 只有足够接近才认为是同一列；否则这个表头没有对应的数据字段。
    if (best && best.distance <= 120) {
      usedFields.add(best.field);
      return { header: label, field: best.field };
    }
    return { header: label, field: null };
  });
  for (const column of columns) {
    if (column.field !== null) continue;
    deviations.push({
      kind: "column_without_provable_field",
      component_id: component.component_id,
      text: column.header.text,
      note:
        "该列在目标页面上有表头和内容，但其内容无法证明来自任何响应字段" +
        "（很可能是由某个字段派生出的展示值）。生成页面保留该列但留空，不猜映射。",
    });
  }
  // 数据行里没能对上响应字段的单元格：按横向位置聚成列，以列位置（而不是采集到的值）标识，
  // 页面上渲染成显式空列，不把采集到的数据文本写进页面。
  const claimedX = [...columns.map((column) => column.header?.rect?.x), ...fieldColumns.map((candidate) => candidate.x)].filter((x) => Number.isFinite(x));
  const orphanColumns = [];
  for (const cell of dataCells.sort((left, right) => left.rect.x - right.rect.x)) {
    const x = Math.round(cell.rect.x);
    if (claimedX.some((claimed) => Math.abs(claimed - cell.rect.x) <= 120)) continue;
    if (orphanColumns.some((orphan) => Math.abs(orphan.x - x) <= 4)) continue;
    orphanColumns.push({ x, header: null, field: null, unboundId: `x${x}` });
  }
  for (const orphan of orphanColumns) {
    deviations.push({
      kind: "column_without_provable_field",
      component_id: component.component_id,
      text: orphan.unboundId,
      note:
        `数据行里 x=${orphan.x} 处有内容，但无法证明它来自任何响应字段（可能是格式化后的展示值）；` +
        "页面保留该列但留空并显式标记，不把采集到的值写进页面。",
    });
  }
  // 没被任何表头认领的字段仍然要渲染，附在最后。
  const trailing = fieldColumns.filter((candidate) => !usedFields.has(candidate.field)).map((candidate) => ({ header: null, field: candidate.field }));
  const withOrphans = (list) => [...list, ...orphanColumns];
  return {
    fields,
    columns: withOrphans(headerLabels.length > 0 ? [...columns, ...trailing] : fieldColumns.map((candidate) => ({ header: null, field: candidate.field }))),
    cellStyle,
    headerLabels,
    arrayPath: structure.array_path,
    operationId: structure.operation_id,
  };
}

function renderComponent({ component, tree, behaviors, deviations, implementedOperations, assetMarkup, wiring, depth = 0 }) {
  const pad = "  ".repeat(depth + 3);
  const tag = /^[a-z][a-z0-9]*$/.test(component.tag ?? "") ? component.tag : "div";
  const style = styleObject(component);
  const lines = [];
  const styleAttribute = Object.keys(style).length > 0 ? ` style={${JSON.stringify(style)}}` : "";
  lines.push(`${pad}<${tag} data-component=${jsx(component.component_id)}${styleAttribute}>`);

  if (component.repeating_structure?.is_repeating) {
    const { columns, cellStyle, headerLabels, arrayPath } = renderRepeating({ component, deviations });
    const rowsPath = JSON.stringify(arrayPath.replace(/\[\]$/, "").split("."));
    // 观察到的容器是 <table> 时必须渲染 tr/td —— 在 table 里塞 div 是无效 HTML，
    // 浏览器会把它挪出表格，渲染结果就不是目标的结构了。
    const isTable = tag === "table";
    const rowTag = isTable ? "tr" : "div";
    const cellTag = isTable ? "td" : "span";
    if (headerLabels.length > 0 || columns.some((column) => column.unboundId)) {
      const headCellTag = isTable ? "th" : "span";
      if (isTable) lines.push(`${pad}  <thead>`);
      lines.push(`${pad}  ${isTable ? "  <tr>" : "<div data-header-row=\"\">"}`);
      for (const column of columns) {
        if (column.unboundId) {
          lines.push(`${pad}    <${headCellTag} data-unbound-column=${jsx(column.unboundId)} title="来源未证明" />`);
          continue;
        }
        if (!column.header) {
          lines.push(`${pad}    <${headCellTag} data-header-missing="" />`);
          continue;
        }
        const headStyle = labelStyleObject(column.header);
        const headStyleAttribute = Object.keys(headStyle).length > 0 ? ` style={${JSON.stringify(headStyle)}}` : "";
        // 来源未证明的列：表头也带显式标记，不让缺口只存在于单元格里。
        const unbound = column.field === null ? ` data-unbound-column=${jsx(column.header.text)} title="来源未证明"` : "";
        lines.push(`${pad}    <${headCellTag}${unbound}${headStyleAttribute}>{${jsx(column.header.text)}}</${headCellTag}>`);
      }
      lines.push(`${pad}  ${isTable ? "  </tr>" : "</div>"}`);
      if (isTable) lines.push(`${pad}  </thead>`);
    }
    if (isTable) lines.push(`${pad}  <tbody>`);
    const rowPad = isTable ? `${pad}  ` : pad;
    lines.push(`${rowPad}  {((readPath(payload, ${rowsPath}) as Record<string, unknown>[] | undefined) ?? []).map((row, rowIndex) => (`);
    lines.push(`${rowPad}    <${rowTag} key={rowIndex} data-row="">`);
    for (const column of columns) {
      const cellStyleAttribute = Object.keys(cellStyle).length > 0 ? ` style={${JSON.stringify(cellStyle)}}` : "";
      if (column.field === null) {
        // 这一列的内容没有可证明的来源 —— 留空并标出来，不填猜测值。
        lines.push(`${rowPad}      <${cellTag} data-field-unprovable=${jsx(column.unboundId ?? column.header?.text ?? "")} data-unbound-column=${jsx(column.unboundId ?? column.header?.text ?? "")} title="来源未证明"${cellStyleAttribute} />`);
        continue;
      }
      lines.push(`${rowPad}      <${cellTag} data-field=${jsx(column.field)}${cellStyleAttribute}>{String(row[${jsx(column.field)}] ?? "")}</${cellTag}>`);
    }
    lines.push(`${rowPad}    </${rowTag}>`);
    lines.push(`${rowPad}  ))}`);
    if (isTable) lines.push(`${pad}  </tbody>`);
  } else {
    // 非重复区域：逐字渲染观察到的文案（已绑定的按数据渲染）。
    const orderedLabels = component.labels
      .slice()
      .sort((left, right) => (left.rect?.y ?? 0) - (right.rect?.y ?? 0) || (left.rect?.x ?? 0) - (right.rect?.x ?? 0));
    for (const label of orderedLabels) {
      // 属于某个控件的文案交给控件渲染，避免重复。
      const ownedByControl = component.controls.some((control) => (control.label_indices ?? []).includes(label.label_index));
      if (ownedByControl) continue;
      const labelStyleAttribute = Object.keys(labelStyleObject(label)).length > 0
        ? ` style={${JSON.stringify(labelStyleObject(label))}}`
        : "";
      if (label.data_binding.bound && label.data_binding.row_index === null) {
        const path = JSON.stringify(label.data_binding.target_json_path.split("."));
        lines.push(`${pad}  <span data-bound=${jsx(label.data_binding.target_json_path)}${labelStyleAttribute}>{String(readPath(payload, ${path}) ?? "")}</span>`);
      } else {
        lines.push(`${pad}  <span${labelStyleAttribute}>{${jsx(label.text)}}</span>`);
      }
    }
  }

  for (const control of component.controls) {
    lines.push(`${pad}  ${renderControl({ control, component, behaviors, deviations, implementedOperations, assetMarkup, wiring })}`);
  }

  // 重复区域里的子区域是被采集到的**数据行**（例如每个 <tr> 一个区域）：它们的内容就是 .map() 要渲染的数据，
  // 不能再逐字写进页面（那会把采集到的样本行写死）。只记偏差，不渲染。
  const rowChildren = component.repeating_structure?.is_repeating ? tree.childrenOf.get(component.component_id) ?? [] : [];
  if (rowChildren.length > 0) {
    deviations.push({
      kind: "repeated_row_regions_not_rendered",
      component_id: component.component_id,
      text: `${rowChildren.length} 个子区域`,
      note:
        `重复区域 ${component.component_id} 内有 ${rowChildren.length} 个被采集到的数据行子区域，其文案与控件是样本数据，` +
        "不写进页面；数据行只来自接口响应。行内操作控件（修改/删除等）因此不在页面上，属于缺口。",
    });
  }
  for (const child of rowChildren.length > 0 ? [] : tree.childrenOf.get(component.component_id) ?? []) {
    lines.push(
      renderComponent({ component: child, tree, behaviors, deviations, implementedOperations, assetMarkup, wiring, depth: depth + 1 }),
    );
  }

  lines.push(`${pad}</${tag}>`);
  return lines.join("\n");
}

/**
 * 生成页面。
 * @returns {{ source: string|null, deviations: Array, driving_operation: string|null, refusal: string|null }}
 */
export function emitPageFile({
  componentsSpec,
  behaviorsSpec,
  apiOperations,
  implementedOperationIds,
  routePath,
  assetMarkup = new Map(),
  databaseOperations = [],
  requestHeaderOverrides = {},
  sessionHeader = null,
}) {
  const deviations = [];
  const implementedOperations = new Set(implementedOperationIds);
  const components = componentsSpec.components ?? [];
  const behaviors = behaviorsSpec.behaviors ?? [];

  // 页面靠哪个操作取数？只认**被证明的重复结构**指向的那个操作，
  // 并且它必须真的被生成了。否则页面没有数据来源 —— 直接拒绝生成，不做静态假页面。
  const repeating = components.find((component) => component.repeating_structure?.is_repeating);
  const drivingOperationId = repeating?.repeating_structure?.operation_id ?? null;
  if (!drivingOperationId) {
    return {
      source: null,
      deviations,
      driving_operation: null,
      refusal:
        "Spec 里没有任何被证明的重复数据结构，无法确定页面的数据来源操作；" +
        "不生成只有静态文案的假页面。",
    };
  }
  if (!implementedOperations.has(drivingOperationId)) {
    return {
      source: null,
      deviations,
      driving_operation: drivingOperationId,
      refusal:
        `页面取数依赖操作 ${drivingOperationId}，但该操作没有被生成（Spec 要求拒绝或契约不完整）。` +
        "没有真实数据来源就不生成页面 —— 不用假数据兜底。",
    };
  }
  const drivingApi = apiOperations.find((operation) => operation.operation_id === drivingOperationId);
  if (!drivingApi) {
    return { source: null, deviations, driving_operation: drivingOperationId, refusal: "找不到取数操作的 API 契约。" };
  }

  // ---- 取数请求头：来自驱动操作的 header 绑定（Spec 观察到的值），可被架构输入覆盖 ----
  const drivingDb = databaseOperations.find((operation) => operation.operation_id === drivingOperationId) ?? null;
  const headerBindings = (drivingDb?.parameter_bindings ?? []).filter((binding) => binding.source === "header");
  if ((drivingDb?.parameter_bindings ?? []).some((binding) => binding.source === "session")) {
    return {
      source: null,
      deviations,
      driving_operation: drivingOperationId,
      refusal: sessionHeader
        ? `页面取数操作 ${drivingOperationId} 绑定了会话来源（session），页面不能写死会话用户；不生成页面。`
        : `页面取数操作 ${drivingOperationId} 绑定了会话来源（session），但架构未声明会话来源（session.user_id）；不补默认身份，不生成页面。`,
    };
  }
  const requestHeaders = {};
  for (const name of [...new Set(headerBindings.map((binding) => String(binding.source_path).toLowerCase()))]) {
    const override = requestHeaderOverrides[name];
    const observed = headerBindings.find((binding) => String(binding.source_path).toLowerCase() === name)?.value;
    const value = override !== undefined ? override : observed;
    if (value === null || value === undefined || String(value) === "") {
      return {
        source: null,
        deviations,
        driving_operation: drivingOperationId,
        refusal: `页面取数操作 ${drivingOperationId} 需要请求头 ${name}，Spec 没有观察值，架构输入 frontend.request_headers 也没有提供；不生成页面。`,
      };
    }
    requestHeaders[name] = String(value);
    deviations.push({
      kind: "frontend_header_default",
      gap_id: `G3-frontend-header-default-${name}`,
      component_id: null,
      text: name,
      note:
        override !== undefined
          ? `页面请求携带架构输入 frontend.request_headers 提供的 ${name} 值；换环境需改架构输入后重新生成。`
          : `页面请求携带采集时观察到的 ${name} 值；Spec 无法区分它是请求头、会话派生还是常量；换环境需改架构输入 frontend.request_headers 并重新生成。`,
      impact: `页面取数请求的 ${name} 是写进前端代码的默认值，不是登录态；值不对时后端按头守卫返回 400。`,
    });
  }
  for (const name of Object.keys(requestHeaderOverrides)) {
    if (!(name in requestHeaders)) {
      deviations.push({
        kind: "frontend_header_override_unused",
        gap_id: `G3-frontend-header-override-unused-${name}`,
        component_id: null,
        text: name,
        note: `架构输入 frontend.request_headers 提供了 ${name}，但页面取数操作的 Spec 没有绑定这个头，未使用。`,
        impact: "无；该覆盖值没有进入生成的页面。",
      });
    }
  }

  const tree = buildComponentTree(components);
  const unresolved = components.filter((component) => !component.is_dom_container);
  for (const component of unresolved) {
    deviations.push({
      kind: "unresolved_label_band_not_rendered",
      component_id: component.component_id,
      note: "该标签带在采集时没有找到自己的 DOM 容器，属于采集缺口；不猜一个容器把它渲染出来。",
    });
  }
  for (const component of components) {
    if (!component.is_dom_container) continue;
    deviations.push({
      kind: "semantic_name_missing",
      component_id: component.component_id,
      note: "组件 Spec 的语义命名仍是 AGENT_TODO；生成代码只用 data-component 标机器 id，不对外展示语义名。",
    });
  }

  const requestUrl = new URL(drivingApi.exact_url);
  const query = requestUrl.search;
  const sameRoute = apiOperations.filter(
    (operation) => operation.method === drivingApi.method && operation.path_template === drivingApi.path_template,
  );
  const allParams = sameRoute.flatMap((operation) => (operation.request?.parameters ?? []).filter((param) => param.source === "query"));
  const pageParamSpec = allParams.find((param) => param.behavior === "pagination_page") ?? null;
  const filterParams = [...new Set(allParams.filter((param) => param.behavior === "filter").map((param) => param.name))];
  const managed = new Set([pageParamSpec?.name, ...filterParams].filter(Boolean));
  const baseQuery = new URLSearchParams();
  for (const [key, value] of requestUrl.searchParams) if (!managed.has(key)) baseQuery.append(key, value);
  // 下拉选项只取行为里真实选过的值。
  const observedFilterValues = new Map();
  for (const behavior of behaviors) {
    if (behavior.action !== "select" || behavior.status !== "ok") continue;
    const name = behavior.control?.id;
    const value = behavior.requested_target?.value;
    if (!filterParams.includes(name) || value === null || value === undefined) continue;
    if (!observedFilterValues.has(name)) observedFilterValues.set(name, new Set());
    observedFilterValues.get(name).add(String(value));
  }
  const wiring = { pageParam: pageParamSpec?.name ?? null, filterParams, observedFilterValues };
  const firstPage = pageParamSpec?.example ?? 1;
  const body = tree.roots
    .map((component) => renderComponent({ component, tree, behaviors, deviations, implementedOperations, assetMarkup, wiring }))
    .join("\n");

  const source = `"use client";
// GENERATED from this run's Spec package by @baseline/code-generator.
//
// 结构来自组件 Spec 的实测矩形包含关系；样式只写实测到的计算样式；
// 文案：能证明来自 API 字段的按数据渲染，其余逐字渲染原文；
// 交互只接 BEHAVIORS 里实际观察到的行为。
// 不要手改本文件 —— 需要修改请改 Spec 并重新生成。
import { useCallback, useEffect, useState } from "react";

const DATA_PATH = ${jsx(requestUrl.pathname)};
const BASE_QUERY = ${jsx(baseQuery.toString())};
const PAGE_PARAM = ${jsx(wiring.pageParam)} as string | null;
const FIRST_PAGE = ${Number(firstPage)};
// 取数操作的 header 绑定：采集时观察到的值（或架构输入的覆盖值），不是登录态；见交付缺口 G3-frontend-header-default-*。
const REQUEST_HEADERS: Record<string, string> = ${JSON.stringify(requestHeaders)};

/** 请求地址由页码与已应用的筛选拼出；不再固定为采集样本的 URL。 */
function buildEndpoint(page: number, filters: Record<string, string>): string {
  const params = new URLSearchParams(BASE_QUERY);
  if (PAGE_PARAM !== null) params.set(PAGE_PARAM, String(page));
  for (const [name, value] of Object.entries(filters)) {
    if (value !== "") params.set(name, value);
  }
  return \`\${DATA_PATH}?\${params.toString()}\`;
}

/** 按路径安全读取未知形状的响应，避免对 unknown 做隐式 any 索引。 */
function readPath(source: unknown, path: readonly string[]): unknown {
  let current: unknown = source;
  for (const key of path) {
    if (current === null || typeof current !== "object") return undefined;
    current = (current as Record<string, unknown>)[key];
  }
  return current;
}

export default function Page() {
  const [payload, setPayload] = useState<unknown>(null);
  const [error, setError] = useState<string | null>(null);

  const [page, setPage] = useState<number>(FIRST_PAGE);
  const [draft, setDraft] = useState<Record<string, string>>({});
  const [applied, setApplied] = useState<Record<string, string>>({});

  const load = useCallback(async (targetPage: number, filters: Record<string, string>) => {
    try {
      const response = await fetch(buildEndpoint(targetPage, filters), { headers: { accept: "application/json", ...REQUEST_HEADERS } });
      if (!response.ok) {
        // 后端拒绝（例如 501 未支持的请求形态）必须显示出来，不能静默留空。
        setError(\`data request failed: HTTP \${response.status}\`);
        setPayload(null);
        return;
      }
      setError(null);
      setPayload(await response.json());
    } catch (caught) {
      setError(String(caught instanceof Error ? caught.message : caught));
      setPayload(null);
    }
  }, []);

  const reload = () => load(page, applied);

  useEffect(() => {
    void load(page, applied);
  }, [load, page, applied]);

  return (
    <main data-generated-page=${jsx(routePath)}>
      {error === null ? null : <div data-error="">{error}</div>}
${body}
    </main>
  );
}
`;

  return {
    source,
    deviations,
    driving_operation: drivingOperationId,
    data_endpoint: `${requestUrl.pathname}${query}`,
    request_headers: requestHeaders,
    refusal: null,
  };
}

export const PAGE_LAYOUT = `// GENERATED by @baseline/code-generator.
export const metadata = { title: "generated" };

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="zh-CN">
      <body style={{ margin: 0 }}>{children}</body>
    </html>
  );
}
`;

export function pageFilePath(routePath) {
  const segments = String(routePath).split("/").filter(Boolean);
  return ["src", "app", ...segments, "page.tsx"].join("/");
}
