/** 多 INSERT（主子表一起新建）与单 INSERT 基线的最小 Spec 操作夹具，形状按 spec-analyzer 产出的 last_insert_id_of_statement。 */

const SERVER_NOW_ARGS = { tolerance_ms: 2000, db_wall_clock_utc_offset_minutes: 480, utc_offset_evidence_level: "DERIVED" };
const at = (order, extra) => ({ statement_order: order, ...extra });

const common = (order) => [
  at(order, { source: "header", source_path: "tenant-id", placeholder: "header_tenant_id", value: "1" }),
  at(order, { source: "server", source_path: "statement_time", placeholder: "server_now", transform: "server_now", transform_args: { ...SERVER_NOW_ARGS } }),
  at(order, { source: "session", source_path: "data.user.id", placeholder: "session_user_id", value: null }),
  at(order, { source: "session", source_path: "data.user.id", placeholder: "session_user_id", value: null }),
];

const tail = "create_time, update_time, creator, updater, tenant_id) VALUES";
const tailValues = ":server_now, :server_now, :session_user_id, :session_user_id, :header_tenant_id)";

export function lastInsertBinding(extra = {}) {
  return at(1, {
    source: "server",
    source_path: "last_insert_id",
    placeholder: "last_insert_id_stu",
    transform: "last_insert_id_of_statement",
    table: "stu",
    evidence_level: "DERIVED",
    from_statement_order: 0,
    ...extra,
  });
}

/** 学生 -> 课程、班级：student_id 来自主 INSERT 的自增主键。 */
export function multiInsertOperation() {
  return {
    operation_id: "create",
    completeness: { binding_complete: true },
    statements: [
      { order: 0, role: "write", parameterized_sql: `INSERT INTO stu (name, birthday, ${tail} (:body_name, :body_birthday, ${tailValues}` },
      { order: 1, role: "write", parameterized_sql: `INSERT INTO course (student_id, name, score, ${tail} (:last_insert_id_stu, :body_c_name, :body_c_score, ${tailValues}` },
      { order: 2, role: "write", parameterized_sql: `INSERT INTO grade (student_id, name, ${tail} (:last_insert_id_stu, :body_g_name, ${tailValues}` },
    ],
    parameter_bindings: [
      at(0, { source: "body", source_path: "name", placeholder: "body_name" }),
      at(0, { source: "body", source_path: "birthday", placeholder: "body_birthday", transform: "epoch_ms_to_mysql_datetime", transform_args: { utc_offset_minutes: 480 } }),
      ...common(0),
      at(1, { source: "body", source_path: "courses[0].name", placeholder: "body_c_name" }),
      at(1, { source: "body", source_path: "courses[0].score", placeholder: "body_c_score" }),
      ...common(1),
      lastInsertBinding(),
      at(2, { source: "body", source_path: "grade.name", placeholder: "body_g_name" }),
      ...common(2),
      lastInsertBinding({ statement_order: 2 }),
    ],
    response_derived_mappings: [{ target_json_path: "data", source: "insert_generated_key", statement_order: 0, table: "stu", primary_key: "id", evidence_level: "OBSERVED" }],
    response_envelope: { data_path: null, payload_path: "data", payload_kind: "scalar", constants: { code: 0, msg: "" } },
    result_assembly: { root_statement_order: null },
    transaction: { mode: "autocommit_each_statement", evidence_level: "DERIVED" },
    pagination: { total_source: null },
  };
}

/** 单 INSERT 基线（demo01 create 形状）：生成物必须与引入 last_insert_id 之前逐字节相同。 */
export function singleInsertOperation() {
  return {
    operation_id: "create",
    completeness: { binding_complete: true },
    statements: [{ order: 0, role: "write", parameterized_sql: `INSERT INTO stu (name, birthday, ${tail} (:body_name, :body_birthday, ${tailValues}` }],
    parameter_bindings: [
      at(0, { source: "body", source_path: "name", placeholder: "body_name" }),
      at(0, { source: "body", source_path: "birthday", placeholder: "body_birthday", transform: "epoch_ms_to_mysql_datetime", transform_args: { utc_offset_minutes: 480 } }),
      ...common(0),
    ],
    response_derived_mappings: [{ target_json_path: "data", source: "insert_generated_key", statement_order: 0, evidence_level: "OBSERVED" }],
    response_envelope: { data_path: null, payload_path: "data", payload_kind: "scalar", constants: { code: 0, msg: "" } },
    result_assembly: { root_statement_order: null },
    transaction: { mode: "autocommit_each_statement", evidence_level: "DERIVED" },
    pagination: { total_source: null },
  };
}

export const CREATE_API = { operation_id: "create", method: "POST", path_template: "/api/c", request: { parameters: [] } };
export const SESSION = { user_id: { source: "request_header", header: "x-session-user-id" } };
