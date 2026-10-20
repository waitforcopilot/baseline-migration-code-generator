/**
 * 功能性页面“子表读取”夹具：在 nested 夹具上加两个子表读取（数组 + 单对象），以及 create 里
 * 子表 INSERT 的外键列由主 INSERT 生成键填充（last_insert_id_of_statement）的证据。
 * 子表读取的字段与列表字段刻意有重合（id、name），用来验证“主表对象读”选择不被子表读取抢走。
 */
import { buildFixture } from "./functional-nested-fixture.mjs";

const q = (name) => ({ source: "query", name, type: "number", examples: [1] });
const TENANT = { source: "header", source_path: "tenant-id", placeholder: "header_tenant_id", value: "1", statement_order: 0 };

export function buildChildrenFixture({ link = true, gradeFields = ["id", "name", "teacher"], extraObjectRead = null } = {}) {
  const fixture = buildFixture({ nested: true });
  const find = (id) => fixture.databaseOperations.find((entry) => entry.operation_id === id);
  const create = find("create");
  create.statements = [
    { order: 0, parameterized_sql: "INSERT INTO t (name, birthday) VALUES (:body_name, :body_birthday)" },
    { order: 1, parameterized_sql: "INSERT INTO c (parent_id, name, score) VALUES (:last_insert_id_t, :body_courses_0__name, :body_courses_0__score)" },
    { order: 2, parameterized_sql: "INSERT INTO g (parent_id, name, teacher) VALUES (:last_insert_id_t, :body_grade_name, :body_grade_teacher)" },
  ];
  if (link) create.parameter_bindings.push({ source: "server", source_path: "last_insert_id", placeholder: "last_insert_id_t", transform: "last_insert_id_of_statement", table: "t", statement_order: 1 });
  find("update").statements = [
    { order: 0, parameterized_sql: "UPDATE t SET name = :body_name WHERE id = :body_id" },
    { order: 3, parameterized_sql: "UPDATE c SET parent_id = :body_courses_0__studentId, name = :body_courses_0__name, score = :body_courses_0__score WHERE id = :body_courses_0__id" },
    { order: 5, parameterized_sql: "UPDATE g SET parent_id = :body_courses_0__studentId, name = :body_grade_name, teacher = :body_grade_teacher WHERE id = :body_grade_id" },
  ];
  fixture.apiOperations.push(
    { operation_id: "course-list", method: "GET", path_template: "/api/course/list", request: { parameters: [q("parentId")] } },
    { operation_id: "grade-get", method: "GET", path_template: "/api/grade/get", request: { parameters: [q("parentId")] } },
  );
  const map = (path, column) => ({ source_column: column, target_json_path: path, transform: "identity" });
  fixture.databaseOperations.push(
    {
      operation_id: "course-list",
      parameter_bindings: [{ source: "query", source_path: "parentId", placeholder: "query_parentId", statement_order: 0 }, TENANT],
      statements: [{ order: 0, parameterized_sql: "SELECT id, parent_id, name, score FROM c WHERE deleted = 0 AND (parent_id = :query_parentId) AND tenant_id = :header_tenant_id" }],
      response_envelope: { data_path: "data", payload_kind: "array" },
      response_mappings: [map("data[].id", "id"), map("data[].studentId", "parent_id"), map("data[].name", "name"), map("data[].score", "score")],
    },
    {
      operation_id: "grade-get",
      parameter_bindings: [{ source: "query", source_path: "parentId", placeholder: "query_parentId", statement_order: 0 }, TENANT],
      statements: [{ order: 0, parameterized_sql: "SELECT id, parent_id, name, teacher FROM g WHERE deleted = 0 AND (parent_id = :query_parentId) AND tenant_id = :header_tenant_id" }],
      response_envelope: { data_path: null, payload_kind: "object" },
      response_mappings: gradeFields.map((field) => map(`data.${field}`, field)),
    },
  );
  if (extraObjectRead) {
    fixture.apiOperations.push({ operation_id: "alt", method: "GET", path_template: "/api/alt", request: { parameters: [q("k")] } });
    fixture.databaseOperations.push({
      operation_id: "alt",
      parameter_bindings: [{ source: "query", source_path: "k", placeholder: "query_k", statement_order: 0 }, TENANT],
      statements: [{ order: 0, parameterized_sql: "SELECT id, name FROM other WHERE k = :query_k" }],
      response_envelope: { data_path: null, payload_kind: "object" },
      response_mappings: extraObjectRead.map((field) => map(`data.${field}`, field)),
    });
  }
  fixture.implementedOperationIds = fixture.apiOperations.map((api) => api.operation_id);
  return fixture;
}
