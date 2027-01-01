// Synthetic CLI contract. This file also runs inside the isolated Electron CLI shim.
export function projectCli(args, stdin, env, sample) {
  const ok = (data, meta = {}) => ({ ok: true, data, meta });
  const type = sample?.type ?? "Task";
  const entity = {
    name: type,
    label: type === "Task" ? "任务" : type,
    visible: true,
    custom: false,
  };
  const fields = [
    ["project", "项目", "entity"],
    ["code", "编号", "text"],
    ["content", "名称", "text"],
    ["due_date", "截止日期", "date"],
    ["duration", "工时", "duration"],
    ["sg_status_list", "状态", "status_list"],
    ["task_assignees", "负责人", "multi_entity"],
    ["entity", "关联", "entity"],
    ["description", "描述", "text"],
  ]
    .filter(
      ([name]) =>
        name === "project" || (sample ? Object.hasOwn(sample.fields, name) : name !== "code"),
    )
    .map(([name, label, type]) => ({ name, label, type, required: false, editable: true }));
  const project = { type: "Project", id: 101 };
  if (args.join(" ") === "auth status --json")
    return ok({ site: "https://fixture.example", method: "script", verified: true });
  if (env.SHOTGRID_READ_ONLY !== "1" || args.at(-1) !== "--json")
    throw Error("Expected read-only JSON");
  if (args[0] === "entities" || args[0] === "explain") {
    if (args[args.indexOf("-p") + 1] !== "101") throw Error("Missing project");
    if (args[0] === "entities")
      return ok(
        [entity, { ...entity, name: "HumanUser" }, { ...entity, name: "Shot", visible: false }],
        { nextOffset: null },
      );
    if (args[1] === type) return ok({ entity: type, fields }, { nextOffset: null });
    const field = fields.find((f) => args[1] === `${type}.${f.name}`);
    if (!field || field.name === "description") throw Error("Unexpected field");
    return ok({
      ...field,
      entity: type,
      visible: true,
      readable: true,
      cardinality: field.type === "multi_entity" ? "many" : "one",
      operations: ["set"],
      constraints: {
        ...(field.type === "status_list" ? { validValues: ["new", "done"] } : {}),
        ...(field.type === "multi_entity" ? { validTypes: ["Group", "HumanUser"] } : {}),
        ...(field.type === "entity" ? { validTypes: ["Shot"] } : {}),
      },
    });
  }
  if (args.join(" ") !== "find -f - --json") throw Error("Unexpected CLI operation");
  const query = JSON.parse(stdin);
  if (query.entity === "Project") {
    const [[key, op, value]] = query.filters;
    if (op !== "is" || query.limit !== 2) throw Error("Expected exact lookup");
    const match = key === "id" ? value === 101 : value === "Example";
    return ok(match ? [{ ...project, name: "Example" }] : [], { hasMore: false });
  }
  if (
    query.entity !== type ||
    !query.filters.some(
      ([key, op, p]) => key === "project" && op === "is" && p.type === "Project" && p.id === 101,
    ) ||
    !query.fields.includes("project")
  )
    throw Error("Unscoped read");
  const id = query.filters.find(([key]) => key === "id")?.[2];
  const rows = Array.from({ length: sample?.count ?? 21 }, (_, i) => ({
    type,
    id: i + 1,
    project,
    code: `EXAMPLE-${i + 1}`,
    content: `示例任务 ${i + 1}`,
    duration: 480,
    due_date: !sample && i === 0 ? null : "2027-06-14",
    sg_status_list: "new",
    entity: { type: "Shot", id: 30, name: "示例镜头" },
    task_assignees: [
      { type: "Group", id: 5, name: "示例组" },
      { type: "HumanUser", id: 5, name: "示例成员" },
    ],
    description: "PRIVATE_UNREQUESTED",
  })).filter((r) => !id || id === r.id);
  const offset = (query.page - 1) * query.limit;
  const page = rows.slice(offset, offset + query.limit);
  return ok(page, { hasMore: page.length === query.limit ? null : false });
}
