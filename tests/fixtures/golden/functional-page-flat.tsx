"use client";
// GENERATED from this run's Spec package by @baseline/code-generator（frontend.mode = functional）。
// 功能性页面：由已生成的后端操作派生，不求页面效果还原。不要手改 —— 需要修改请改 Spec/架构输入并重新生成。
import { useCallback, useEffect, useState } from "react";

type Row = Record<string, unknown>;
type Field = { name: string; label: string; kind: string; sendAs: string };
type Filter = { name: string; kind: string; count: number; options: string[] };
type Config = {
  list: { path: string; pageParam: string; sizeParam: string; pageSize: number; firstPage: number; hasTotal: boolean };
  columns: { field: string; label: string; kind: string }[];
  pkField: string | null;
  shapes: string[][];
  filters: Filter[];
  get: { path: string; param: string; fields: string[] } | null;
  create: { path: string; fields: Field[] } | null;
  update: { path: string; method: string; idField: string; fields: Field[] } | null;
  remove: { path: string; param: string } | null;
  batch: { path: string; param: string; separator: string } | null;
};

const CONFIG: Config = {"list":{"path":"/api/page","pageParam":"pageNo","sizeParam":"pageSize","pageSize":20,"firstPage":1,"hasTotal":true},"columns":[{"field":"id","label":"id","kind":"text"},{"field":"name","label":"name","kind":"text"}],"pkField":"id","shapes":[[]],"filters":[],"get":{"path":"/api/get","param":"id","fields":["id","name"]},"create":{"path":"/api/create","fields":[{"name":"name","label":"name","kind":"text","sendAs":"number"},{"name":"birthday","label":"birthday","kind":"datetime","sendAs":"string"}]},"update":{"path":"/api/update","method":"PUT","idField":"id","fields":[{"name":"name","label":"name","kind":"text","sendAs":"number"}]},"remove":null,"batch":null};
// 请求头：Spec 观察到的 header 绑定默认值（不是登录态）；写操作的会话头是架构输入里的配置值（不是登录用户）。
const HEADERS: Record<string, string> = {"tenant-id":"1"};
const SESSION_HEADERS: Record<string, string> = {"x-session-user-id":"9001"};

const pad = (value: number) => String(value).padStart(2, "0");
/** epoch 毫秒 → 本地时间字符串 */
function formatMs(value: unknown): string {
  if (value === null || value === undefined || value === "") return "";
  const date = new Date(Number(value));
  if (Number.isNaN(date.getTime())) return String(value);
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}
function toLocalInput(value: unknown): string {
  const text = formatMs(value);
  return text === "" ? "" : text.replace(" ", "T");
}

async function describeFailure(response: Response): Promise<string> {
  const text = await response.text().catch(() => "");
  return `HTTP ${response.status}：${text.slice(0, 200)}`;
}

export default function Page() {
  const [rows, setRows] = useState<Row[]>([]);
  const [total, setTotal] = useState<number | null>(null);
  const [page, setPage] = useState<number>(CONFIG.list.firstPage);
  const [draft, setDraft] = useState<Record<string, string[]>>({});
  const [applied, setApplied] = useState<Record<string, string[]>>({});
  const [message, setMessage] = useState<string | null>(null);
  const [form, setForm] = useState<{ mode: "create" | "edit"; id?: unknown; values: Record<string, string> } | null>(null);


  const load = useCallback(async (targetPage: number, filters: Record<string, string[]>) => {
    const params = new URLSearchParams();
    params.set(CONFIG.list.pageParam, String(targetPage));
    params.set(CONFIG.list.sizeParam, String(CONFIG.list.pageSize));
    for (const [name, values] of Object.entries(filters)) for (const value of values) params.append(name, value);
    try {
      const response = await fetch(`${CONFIG.list.path}?${params.toString()}`, { headers: { accept: "application/json", ...HEADERS } });
      if (!response.ok) {
        setMessage(await describeFailure(response));
        setRows([]);
        return;
      }
      const body = (await response.json()) as { data?: { list?: Row[]; total?: number } };
      setRows(body.data?.list ?? []);
      setTotal(typeof body.data?.total === "number" ? body.data.total : null);
      setMessage(null);
    } catch (caught) {
      setMessage(String(caught instanceof Error ? caught.message : caught));
      setRows([]);
    }
  }, []);

  useEffect(() => {
    void load(page, applied);
  }, [load, page, applied]);

  const reload = () => load(page, applied);

  /** 查询：参数名集合必须与某个已生成形状完全一致，否则不发请求。 */
  function search() {
    const filled: Record<string, string[]> = {};
    for (const filter of CONFIG.filters) {
      const values = (draft[filter.name] ?? []).map((value) => value.trim());
      if (values.every((value) => value === "")) continue;
      if (values.length !== filter.count || values.some((value) => value === "")) {
        setMessage(`查询项 ${filter.name} 需要填写 ${filter.count} 个值`);
        return;
      }
      filled[filter.name] = values;
    }
    const key = Object.keys(filled).sort().join(",");
    if (!CONFIG.shapes.some((shape) => shape.join(",") === key)) {
      setMessage(`没有与查询条件（${key === "" ? "空" : key}）对应的已生成请求形状，未发送请求`);
      return;
    }
    setMessage(null);
    setPage(CONFIG.list.firstPage);
    setApplied(filled);
  }

  function reset() {
    setDraft({});
    setApplied({});
    setMessage(null);
    setPage(CONFIG.list.firstPage);
  }

  const lastPage = total === null ? null : Math.max(CONFIG.list.firstPage, CONFIG.list.firstPage + Math.ceil(total / CONFIG.list.pageSize) - 1);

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


  function buildBody(fields: { name: string; kind: string; sendAs: string }[], values: Record<string, string>): Record<string, unknown> | null {
    const body: Record<string, unknown> = {};
    for (const field of fields) {
      const raw = values[field.name] ?? "";
      if (raw.trim() === "") {
        setMessage(`字段 ${field.name} 不能为空`);
        return null;
      }
      if (field.kind === "datetime") {
        const ms = new Date(raw).getTime();
        if (Number.isNaN(ms)) {
          setMessage(`字段 ${field.name} 不是有效的日期时间`);
          return null;
        }
        body[field.name] = field.sendAs === "string" ? String(ms) : ms;
      } else if (field.kind === "number") {
        const value = Number(raw);
        if (!Number.isFinite(value)) {
          setMessage(`字段 ${field.name} 不是有效数字`);
          return null;
        }
        body[field.name] = value;
      } else {
        body[field.name] = raw;
      }
    }
    return body;
  }


  async function submitCreate() {
    if (form === null || !CONFIG.create) return;
    const body = buildBody(CONFIG.create.fields, form.values);
    if (body === null) return;
    if (await write("POST", CONFIG.create.path, body)) {
      setForm(null);
      await reload();
    }
  }


  async function startEdit(row: Row) {
    if (!CONFIG.get || !CONFIG.update || !CONFIG.pkField) return;
    const id = row[CONFIG.pkField];
    try {
      const response = await fetch(`${CONFIG.get.path}?${CONFIG.get.param}=${encodeURIComponent(String(id))}`, { headers: { accept: "application/json", ...HEADERS } });
      if (!response.ok) {
        setMessage(await describeFailure(response));
        return;
      }
      const body = (await response.json()) as { data?: Row };
      const values: Record<string, string> = {};
      for (const field of CONFIG.update.fields) {
        const value = body.data?.[field.name];
        values[field.name] = field.kind === "datetime" ? toLocalInput(value) : value === null || value === undefined ? "" : String(value);
      }
      setMessage(null);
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



  return (
    <main data-generated-page="/p" data-mode="functional">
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
        <button type="button" data-testid="create" data-action="create" onClick={() => setForm({ mode: "create", values: {} })}>新增</button>

      </form>
      {message === null ? null : <div data-testid="message" data-error="">{message}</div>}
      {form === null ? null : (
        <form data-testid={form.mode === "create" ? "create-form" : "edit-form"} onSubmit={(event) => { event.preventDefault(); void (form.mode === "create" ? submitCreate() : submitEdit()); }}>
          {(form.mode === "create" ? CONFIG.create!.fields : CONFIG.update!.fields).map((field) => (
            <label key={field.name} style={{ display: "block" }}>
              {field.label}
              {field.kind === "textarea" ? (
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
      )}
      <table data-testid="table">
        <thead>
          <tr>

            {CONFIG.columns.map((column) => <th key={column.field} data-column={column.field}>{column.label}</th>)}
            <th data-column="__actions" />
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex} data-row="" data-pk={CONFIG.pkField ? String(row[CONFIG.pkField] ?? "") : undefined}>

              {CONFIG.columns.map((column) => (
                <td key={column.field} data-field={column.field}>{column.kind === "datetime" ? formatMs(row[column.field]) : String(row[column.field] ?? "")}</td>
              ))}
              <td>
                <button type="button" data-testid="edit" data-action="edit" onClick={() => void startEdit(row)}>修改</button>

              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <div data-testid="pager">
        <button type="button" data-testid="page-prev" data-action="page-prev" disabled={page <= CONFIG.list.firstPage} onClick={() => setPage(page - 1)}>上一页</button>
        <input data-testid="page-input" type="number" min={CONFIG.list.firstPage} value={page} onChange={(event) => { const next = Number(event.target.value); if (Number.isInteger(next) && next >= CONFIG.list.firstPage) setPage(next); }} />
        <button type="button" data-testid="page-next" data-action="page-next" disabled={lastPage !== null ? page >= lastPage : rows.length < CONFIG.list.pageSize} onClick={() => setPage(page + 1)}>下一页</button>
        <span data-testid="total">{total === null ? "" : `共 ${total} 条`}</span>
      </div>
    </main>
  );
}
