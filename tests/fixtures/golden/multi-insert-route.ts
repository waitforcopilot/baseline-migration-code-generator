// GENERATED from this run's Spec package by @baseline/code-generator.
// 每条 SQL、每个参数绑定、每个响应字段都来自 Spec 的证据；不要手改本文件 ——
// 需要修改请改 Spec 并重新生成。
import { runQuery, runWrite, type BindValue } from "@/lib/db";
import { now } from "@/lib/clock";

// 把时刻格式化成数据库墙钟字面量（UTC + offsetMinutes）。毫秒不足三位时去掉尾随 0、整秒不带小数，
// 与采集到的 SQL 字面量同形；小数秒交给 MySQL 按列精度处理，这里不自行舍入。
function formatMysqlWallClock(epochMs: number, offsetMinutes: number): string {
  const d = new Date(epochMs + offsetMinutes * 60000);
  const p = (n: number, width = 2) => String(n).padStart(width, "0");
  const ms = d.getUTCMilliseconds();
  const fraction = ms === 0 ? "" : `.${p(ms, 3).replace(/0+$/, "")}`;
  return `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}${fraction}`;
}

// 请求体里的毫秒时间戳 → 数据库墙钟字面量。必须是有限的安全整数（数字，或十进制整数字符串），
// 且按 Spec 偏移换算后的墙钟落在 MySQL DATETIME 可表示范围（1000-01-01 00:00:00 ~ 9999-12-31 23:59:59）内；
// 其它形态返回 null（调用方 400，SQL 之前）。
function epochMsToMysqlDatetime(value: unknown, offsetMinutes: number): string | null {
  const ms =
    typeof value === "number" ? value : typeof value === "string" && /^-?\d+$/.test(value) ? Number(value) : Number.NaN;
  if (!Number.isSafeInteger(ms)) return null;
  const wall = ms + offsetMinutes * 60000;
  // 上界留出 .499：列没有小数秒时 MySQL 会把 ≥ .5 的毫秒进位，9999-12-31 23:59:59.5 进位后超出范围。
  if (wall < Date.UTC(1000, 0, 1) || wall > Date.UTC(9999, 11, 31, 23, 59, 59, 499)) return null;
  return formatMysqlWallClock(ms, offsetMinutes);
}

// 取嵌套请求体字段（Spec 的展平路径已拆成段；数字段是数组下标）。沿途缺失或类型不符返回 undefined。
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

export const dynamic = "force-dynamic";

export async function POST(request: Request) {
  const url = new URL(request.url);
  try {
    const observedShape = [...new Set(url.searchParams.keys())].sort().join(",");
    const supportedShapes = new Map<string, string>([["","create"]]);
    const refusedShapes = new Map<string, string>([]);
    if (!supportedShapes.has(observedShape)) {
      const refusedReason = refusedShapes.get(observedShape);
      // 这里必须在任何 runQuery 之前返回。501 = 本工程没有实现这个请求形态。
      return Response.json(
        {
          error: "unsupported request shape",
          observed_query_parameters: observedShape === "" ? [] : observedShape.split(","),
          reason: refusedReason ?? "this request shape was never observed during capture",
          supported_query_parameter_shapes: [...supportedShapes.keys()].map((shape) => (shape === "" ? [] : shape.split(","))),
        },
        { status: 501 },
      );
    }
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
    if (body === null || typeof body !== "object") {
      return Response.json({ error: "request body must be a JSON object" }, { status: 400 });
    }
    {
      const headerValue = request.headers.get("tenant-id") ?? "";
      if (headerValue.replace(/[\s\u00a0\u2007\ufeff\u200b-\u200d\u2060]/g, "") === "" || headerValue.includes(",") || !/^(0|-?[1-9]\d*)$/.test(headerValue)) {
        return Response.json({ error: "missing required header", header: "tenant-id", reason: "header is missing, empty, multi-valued or not integer-like" }, { status: 400 });
      }
    }
    {
      const headerValue = request.headers.get("x-session-user-id") ?? "";
      if (headerValue.replace(/[\s\u00a0\u2007\ufeff\u200b-\u200d\u2060]/g, "") === "" || headerValue.includes(",") || !/^[\x21-\x7e]+$/.test(headerValue)) {
        return Response.json({ error: "missing required header", header: "x-session-user-id", reason: "header is missing, empty, multi-valued or not visible ASCII" }, { status: 400 });
      }
    }
    if (body["name"] === undefined) {
      return Response.json({ error: "missing body field", field: "name" }, { status: 400 });
    }
    if (typeof body["name"] !== "string" && typeof body["name"] !== "number" && typeof body["name"] !== "boolean") {
      return Response.json({ error: "invalid body field", field: "name", reason: "expected a scalar (string, number or boolean)" }, { status: 400 });
    }
    if (body["birthday"] === undefined) {
      return Response.json({ error: "missing body field", field: "birthday" }, { status: 400 });
    }
    if (typeof body["birthday"] !== "string" && typeof body["birthday"] !== "number" && typeof body["birthday"] !== "boolean") {
      return Response.json({ error: "invalid body field", field: "birthday", reason: "expected a scalar (string, number or boolean)" }, { status: 400 });
    }
    if (bodyAt(body, ["courses",0,"name"]) === undefined) {
      return Response.json({ error: "missing body field", field: "courses[0].name" }, { status: 400 });
    }
    if (typeof bodyAt(body, ["courses",0,"name"]) !== "string" && typeof bodyAt(body, ["courses",0,"name"]) !== "number" && typeof bodyAt(body, ["courses",0,"name"]) !== "boolean") {
      return Response.json({ error: "invalid body field", field: "courses[0].name", reason: "expected a scalar (string, number or boolean)" }, { status: 400 });
    }
    if (bodyAt(body, ["courses",0,"score"]) === undefined) {
      return Response.json({ error: "missing body field", field: "courses[0].score" }, { status: 400 });
    }
    if (typeof bodyAt(body, ["courses",0,"score"]) !== "string" && typeof bodyAt(body, ["courses",0,"score"]) !== "number" && typeof bodyAt(body, ["courses",0,"score"]) !== "boolean") {
      return Response.json({ error: "invalid body field", field: "courses[0].score", reason: "expected a scalar (string, number or boolean)" }, { status: 400 });
    }
    if (bodyAt(body, ["grade","name"]) === undefined) {
      return Response.json({ error: "missing body field", field: "grade.name" }, { status: 400 });
    }
    if (typeof bodyAt(body, ["grade","name"]) !== "string" && typeof bodyAt(body, ["grade","name"]) !== "number" && typeof bodyAt(body, ["grade","name"]) !== "boolean") {
      return Response.json({ error: "invalid body field", field: "grade.name", reason: "expected a scalar (string, number or boolean)" }, { status: 400 });
    }
    const dt0_birthday = epochMsToMysqlDatetime((body["birthday"] as BindValue), 480);
    if (dt0_birthday === null) {
      return Response.json({ error: "invalid body field", field: "birthday", expected: "epoch milliseconds" }, { status: 400 });
    }
    const serverNow_480 = formatMysqlWallClock(now().getTime(), 480);
    const write0 = await runWrite(
      "INSERT INTO stu (name, birthday, create_time, update_time, creator, updater, tenant_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [(body["name"] as BindValue), dt0_birthday, serverNow_480, serverNow_480, request.headers.get("x-session-user-id"), request.headers.get("x-session-user-id"), request.headers.get("tenant-id")],
      "POST /api/c (create)",
    );
    const write1 = await runWrite(
      "INSERT INTO course (student_id, name, score, create_time, update_time, creator, updater, tenant_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
      [write0.insertId, (bodyAt(body, ["courses",0,"name"]) as BindValue), (bodyAt(body, ["courses",0,"score"]) as BindValue), serverNow_480, serverNow_480, request.headers.get("x-session-user-id"), request.headers.get("x-session-user-id"), request.headers.get("tenant-id")],
      "POST /api/c (create)",
    );
    const write2 = await runWrite(
      "INSERT INTO grade (student_id, name, create_time, update_time, creator, updater, tenant_id) VALUES (?, ?, ?, ?, ?, ?, ?)",
      [write0.insertId, (bodyAt(body, ["grade","name"]) as BindValue), serverNow_480, serverNow_480, request.headers.get("x-session-user-id"), request.headers.get("x-session-user-id"), request.headers.get("tenant-id")],
      "POST /api/c (create)",
    );
    return Response.json({
      "code": 0,
      "msg": "",
      data: write0.insertId,
    });
  } catch (error) {
    console.error("POST route failed", error);
    return Response.json({ error: "internal error" }, { status: 500 });
  }
}
