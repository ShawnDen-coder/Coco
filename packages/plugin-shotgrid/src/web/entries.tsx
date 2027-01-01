import type { AppViewProps } from "@coco/plugin-sdk/renderer";
import { OP_CREATE } from "../contract.js";
import type { FormProps, ReactApi } from "./types.js";

function isLink(value: unknown) {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const link = value as Record<string, unknown>;
  return (
    typeof link.type === "string" &&
    /^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(link.type) &&
    typeof link.id === "number" &&
    Number.isSafeInteger(link.id) &&
    link.id > 0 &&
    Object.keys(link).every(
      (key) => key === "type" || key === "id" || (key === "name" && typeof link.name === "string"),
    )
  );
}
function isFieldValue(value: unknown) {
  return (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    Number.isFinite(value) ||
    isLink(value) ||
    (Array.isArray(value) && value.every(isLink))
  );
}

// Neither a historical fence nor a model-created widget is a trusted operation.
export function readCandidate(value: unknown): FormProps | null {
  if (!value || typeof value !== "object" || Array.isArray(value)) return null;
  const { entity, projectId, defaults } = value as FormProps;
  if (
    entity !== undefined &&
    (typeof entity !== "string" || !/^[A-Za-z][A-Za-z0-9_]{0,63}$/.test(entity))
  )
    return null;
  if (projectId !== undefined && (!Number.isSafeInteger(projectId) || projectId <= 0)) return null;
  if (
    defaults !== undefined &&
    (!defaults ||
      typeof defaults !== "object" ||
      Array.isArray(defaults) ||
      !Object.values(defaults).every(isFieldValue) ||
      Object.keys(defaults).some(
        (k) =>
          !/^\w{1,80}$/.test(k) ||
          Object.hasOwn(Object.prototype, k) ||
          /^(?:password|secret|token|api_?key|session_?token|previewToken|confirmed|__proto__|prototype)$/i.test(
            k,
          ),
      ))
  )
    return null;
  return { entity, projectId, defaults };
}

export function createRecordViews(React: ReactApi, Form: React.ComponentType<FormProps>) {
  function Create({ draft, submission }: AppViewProps) {
    const [status, setStatus] = React.useState<string | null>("loading");
    const [reload, setReload] = React.useState(0);
    React.useEffect(() => {
      if (!submission) return;
      let active = true;
      submission.status(OP_CREATE).then(
        (value) => {
          if (active) setStatus(value);
        },
        () => {
          if (active) setStatus("unavailable");
        },
      );
      return () => {
        active = false;
      };
    }, [submission, reload]);
    const candidate = readCandidate(draft);
    if (!candidate || !submission)
      return (
        <p role="alert" className="p-4">
          无法恢复候选字段，请重新生成。
        </p>
      );
    if (status === null || status === "rejected" || status === "not_attempted")
      return (
        <>
          {status && (
            <p role="status" className="px-4 pt-3 pr-12 text-footnote">
              {status === "not_attempted"
                ? "上次请求未执行，请核对字段后重新预览。"
                : "上次创建未成功，请核对字段后重新预览。"}
            </p>
          )}
          <Form {...candidate} compact submit={submission.submit} />
        </>
      );
    const messages: Record<string, string> = {
      loading: "正在核对提交记录…",
      unavailable: "无法核对提交记录，请检查连接。",
      pending: "正在等待审批或执行，请勿重复提交。",
      unknown: "结果待核实，请先查询记录，勿重复提交。",
      confirmed: "已创建，无需重复提交。",
    };
    return (
      <div className="flex flex-wrap items-center gap-2 p-4 pr-12 text-footnote">
        <p role="status">{messages[status]}</p>
        {["pending", "unknown", "unavailable"].includes(status) && (
          <button
            type="button"
            className="min-h-8 rounded-lg px-2 hover:bg-muted"
            onClick={() => setReload((n) => n + 1)}
          >
            刷新结果
          </button>
        )}
      </div>
    );
  }

  function Review({ selection, renderSelection }: AppViewProps) {
    if (!selection) return null;
    return (
      <div className="space-y-3 p-4 text-footnote">
        <h3 className="mr-8 font-medium">已核对 {selection.records.length} 条记录 · 只读</h3>
        {renderSelection?.() as React.ReactNode}
      </div>
    );
  }
  return { Create, Review };
}
