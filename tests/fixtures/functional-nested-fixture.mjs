/**
 * 功能性页面嵌套请求体测试夹具：单表（flat）与主子表（nested，参数形态同 demo03 Run-118：
 * body 参数是 array/object，数据库绑定的 source_path 是展平路径 courses[0].name / grade.name）。
 */
const TENANT = { source: "header", source_path: "tenant-id", placeholder: "header_tenant_id", value: "1", statement_order: 0 };
const SESSION = { source: "session", source_path: "data.user.id", placeholder: "session_user_id", value: null, statement_order: 1 };
const q = (name, extra = {}) => ({ source: "query", name, type: "number", examples: [1], ...extra });
const body = (name, type, examples) => ({ source: "body", name, type, examples });
const PAGING = [q("pageNo", { behavior: "pagination_page", examples: [1, 2] }), q("pageSize", { behavior: "pagination_size", examples: [20] })];
const bind = (path, order, extra = {}) => ({ source: "body", source_path: path, placeholder: `body_${path.replace(/[^A-Za-z0-9]/g, "_")}`, statement_order: order, ...extra });

export function buildFixture({ nested = false } = {}) {
  const createParams = [body("name", "string", ["n"]), body("birthday", "string", ["1696152531610"])];
  const createBindings = [bind("name", 0), bind("birthday", 0, { transform: "epoch_ms_to_mysql_datetime" })];
  const updateParams = [body("id", "number", [1]), body("name", "string", ["n"])];
  const updateBindings = [bind("id", 0), bind("name", 1)];
  if (nested) {
    createParams.push(body("courses", "array", [[{ name: "c", score: "90" }]]), body("grade", "object", [{ name: "g", teacher: "t" }]));
    createBindings.push(bind("courses[0].name", 1), bind("courses[0].score", 1), bind("grade.name", 2), bind("grade.teacher", 2));
    updateParams.push(body("courses", "array", [[{ id: 5, studentId: 1, name: "c", score: 80 }]]), body("grade", "object", [{ id: 6, name: "g", teacher: "t" }]));
    updateBindings.push(bind("courses[0].studentId", 2), bind("courses[0].name", 3), bind("courses[0].score", 3), bind("courses[0].id", 3), bind("grade.id", 4), bind("grade.name", 5), bind("grade.teacher", 5));
  }
  const apiOperations = [
    { operation_id: "list", method: "GET", path_template: "/api/page", request: { parameters: PAGING } },
    { operation_id: "get", method: "GET", path_template: "/api/get", request: { parameters: [q("id", { examples: [3] })] } },
    { operation_id: "create", method: "POST", path_template: "/api/create", request: { parameters: createParams } },
    { operation_id: "update", method: "PUT", path_template: "/api/update", request: { parameters: updateParams } },
  ];
  const databaseOperations = [
    {
      operation_id: "list",
      parameter_bindings: [TENANT],
      pagination: { total_source: { statement_order: 0 } },
      response_envelope: { data_path: "data.list" },
      response_mappings: [
        { source_column: "id", target_json_path: "data.list[].id", transform: "identity" },
        { source_column: "name", target_json_path: "data.list[].name", transform: "identity" },
      ],
      statements: [],
    },
    {
      operation_id: "get",
      parameter_bindings: [{ source: "query", source_path: "id", placeholder: "query_id", statement_order: 0 }, TENANT],
      statements: [{ order: 0, parameterized_sql: "SELECT id, name FROM t WHERE id = :query_id AND tenant_id = :header_tenant_id" }],
      response_envelope: { data_path: null, payload_kind: "object" },
      response_mappings: [
        { source_column: "id", target_json_path: "data.id", transform: "identity" },
        { source_column: "name", target_json_path: "data.name", transform: "identity" },
      ],
    },
    {
      operation_id: "create",
      parameter_bindings: [...createBindings, TENANT, SESSION],
      statements: [{ order: 0, parameterized_sql: "INSERT INTO t (name, birthday) VALUES (:body_name, :body_birthday)" }],
      response_derived_mappings: [{ source: "insert_generated_key", evidence_level: "OBSERVED", primary_key: "id", table: "t" }],
    },
    {
      operation_id: "update",
      parameter_bindings: [...updateBindings, TENANT, SESSION],
      statements: [
        { order: 0, parameterized_sql: "UPDATE t SET name = :body_name WHERE id = :body_id" },
        ...(nested ? [{ order: 3, parameterized_sql: "UPDATE c SET name = :body_courses_0__name WHERE id = :body_courses_0__id" }] : []),
      ],
    },
  ];
  return {
    apiOperations,
    databaseOperations,
    implementedOperationIds: apiOperations.map((api) => api.operation_id),
    routePath: "/p",
    requestHeaderOverrides: { "x-session-user-id": "9001" },
    sessionHeader: "x-session-user-id",
  };
}
