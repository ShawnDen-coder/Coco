import type { AlertPreview, EvaluatedAlert } from "../contract.js";
import { OP_ALERTS, OP_DELETE_ALERT, OP_PREVIEW_ALERT, OP_SET_ALERT } from "../contract.js";
import { GLASS_INPUT_STYLE, GLASS_MODULE_STYLE } from "./theme.js";
import type { Host, ReactApi } from "./types.js";
import { renderSkyShell } from "./widgets.js";
export function createWeatherAlerts(React: ReactApi, invokeOperation: Host["invokeOperation"]) {
  const h = React.createElement;
  return function WeatherAlerts(props: {
    city?: string;
    inline?: boolean;
    onCount?: (n: number) => void;
  }) {
    const [alerts, setAlerts] = React.useState<EvaluatedAlert[]>([]);
    const [alertCity, setAlertCity] = React.useState(props.city || "上海");
    const [minTempC, setMinTempC] = React.useState("5");
    const [maxTempC, setMaxTempC] = React.useState("35");
    const [rainThresholdPct, setRainThresholdPct] = React.useState("70");
    const [preview, setPreview] = React.useState<AlertPreview | null>(null);
    const draftRevision = React.useRef(0);
    const invalidatePreview = () => {
      draftRevision.current++;
      setPreview(null);
    };
    const [statusMsg, setStatusMsg] = React.useState("");
    const [errorMsg, setErrorMsg] = React.useState("");
    const [busy, setBusy] = React.useState(false);
    const [loading, setLoading] = React.useState(true);
    const loadAlerts = React.useCallback(async () => {
      try {
        const res = await invokeOperation(OP_ALERTS, {});
        if (res?.outcome === "confirmed") {
          setAlerts(res.data?.records ?? []);
          props.onCount?.(res.data?.records.length ?? 0);
        } else {
          setErrorMsg(res.errorMessage || "读取预警规则失败");
        }
      } catch (err) {
        setErrorMsg((err instanceof Error && err.message) || "读取预警规则失败");
      } finally {
        setLoading(false);
      }
    }, []);
    React.useEffect(() => {
      void loadAlerts();
    }, [loadAlerts]);
    const handlePreview = async () => {
      const revision = draftRevision.current;
      setPreview(null);
      setBusy(true);
      setErrorMsg("");
      setStatusMsg("");
      try {
        const res = await invokeOperation(OP_PREVIEW_ALERT, {
          city: alertCity,
          minTempC: Number(minTempC),
          maxTempC: Number(maxTempC),
          rainThresholdPct: Number(rainThresholdPct),
        });
        if (revision !== draftRevision.current) return;
        if (res?.outcome === "confirmed") {
          setPreview(res.data ?? null);
        } else {
          setErrorMsg(res?.errorMessage || "预览失败");
        }
      } catch (err) {
        if (revision === draftRevision.current)
          setErrorMsg((err instanceof Error && err.message) || "预览失败");
      } finally {
        setBusy(false);
      }
    };

    const handleApply = async () => {
      if (!preview?.previewToken) return;
      setBusy(true);
      setErrorMsg("");
      setStatusMsg("");
      try {
        const res = await invokeOperation(OP_SET_ALERT, {
          city: alertCity,
          minTempC: Number(minTempC),
          maxTempC: Number(maxTempC),
          rainThresholdPct: Number(rainThresholdPct),
          previewToken: preview.previewToken,
        });
        if (res?.outcome === "confirmed") {
          setStatusMsg(`已保存 ${alertCity} 预警规则`);
          setPreview(null);
          await loadAlerts();
        } else {
          setErrorMsg(res?.errorMessage || "保存失败");
        }
      } catch (err) {
        setErrorMsg((err instanceof Error && err.message) || "保存失败");
      } finally {
        setBusy(false);
      }
    };

    const handleDeleteAlert = async (city: string) => {
      setBusy(true);
      setErrorMsg("");
      setStatusMsg("");
      try {
        const res = await invokeOperation(OP_DELETE_ALERT, { city });
        if (res?.outcome === "confirmed") {
          setStatusMsg(`已删除 ${city} 预警规则`);
          await loadAlerts();
        } else {
          setErrorMsg(res?.errorMessage || "删除失败");
        }
      } catch (err) {
        setErrorMsg((err instanceof Error && err.message) || "删除失败");
      } finally {
        setBusy(false);
      }
    };
    const content = (
      <div className="space-y-3">
        {errorMsg && <div role="alert">{errorMsg}</div>}
        {loading ? (
          <div role="status">正在读取预警规则…</div>
        ) : alerts.length > 0 ? (
          <div className="divide-y divide-white/12 rounded-2xl" style={GLASS_MODULE_STYLE}>
            {alerts.map((rule) => (
              <div
                key={rule.city}
                className="flex items-center justify-between gap-2 px-3.5 py-2.5"
              >
                <div className="min-w-0 space-y-0.5">
                  <div className="flex items-center gap-2 text-footnote">
                    <span className="font-medium">{rule.label || rule.city}</span>
                    <span
                      className="rounded-full px-1.5 py-0.5 text-caption"
                      style={
                        rule.triggered
                          ? { background: "rgba(248,113,113,0.3)", color: "#fee2e2" }
                          : { background: "rgba(52,211,153,0.28)", color: "#d1fae5" }
                      }
                    >
                      {rule.status}
                    </span>
                  </div>
                  <div className="text-caption text-white/75">{`${rule.minTempC}–${rule.maxTempC}℃ · 降水≥${rule.rainThresholdPct}% · ${rule.summary}`}</div>
                </div>
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void handleDeleteAlert(rule.city)}
                  className="rounded-full px-2.5 py-1 text-caption text-white/75 hover:bg-white/15 hover:text-white cursor-pointer"
                >
                  删除
                </button>
              </div>
            ))}
          </div>
        ) : (
          <div
            className="rounded-2xl px-3.5 py-3 text-footnote text-white/75"
            style={GLASS_MODULE_STYLE}
          >
            暂无已保存预警规则，可在下方创建。
          </div>
        )}
        <div className="rounded-2xl p-3 space-y-2.5" style={GLASS_MODULE_STYLE}>
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className="text-caption text-white/75">城市</span>
              <input
                type="text"
                value={alertCity}
                onChange={(e) => {
                  setAlertCity(e.target.value);
                  invalidatePreview();
                }}
                className="w-full rounded-xl px-2.5 py-1 text-footnote outline-none"
                style={GLASS_INPUT_STYLE}
              />
            </label>
            <label className="space-y-1">
              <span className="text-caption text-white/75">降水阈值 %</span>
              <input
                type="number"
                value={rainThresholdPct}
                onChange={(e) => {
                  setRainThresholdPct(e.target.value);
                  invalidatePreview();
                }}
                className="w-full rounded-xl px-2.5 py-1 text-footnote outline-none"
                style={GLASS_INPUT_STYLE}
              />
            </label>
            <label className="space-y-1">
              <span className="text-caption text-white/75">低温 ℃</span>
              <input
                type="number"
                value={minTempC}
                onChange={(e) => {
                  setMinTempC(e.target.value);
                  invalidatePreview();
                }}
                className="w-full rounded-xl px-2.5 py-1 text-footnote outline-none"
                style={GLASS_INPUT_STYLE}
              />
            </label>
            <label className="space-y-1">
              <span className="text-caption text-white/75">高温 ℃</span>
              <input
                type="number"
                value={maxTempC}
                onChange={(e) => {
                  setMaxTempC(e.target.value);
                  invalidatePreview();
                }}
                className="w-full rounded-xl px-2.5 py-1 text-footnote outline-none"
                style={GLASS_INPUT_STYLE}
              />
            </label>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => void handlePreview()}
              className="rounded-full px-3 py-1.5 text-footnote font-medium text-white cursor-pointer disabled:opacity-50"
              style={{ background: "rgba(255,255,255,0.2)" }}
            >
              预览 Diff
            </button>
            {preview ? (
              <button
                type="button"
                disabled={busy}
                onClick={() => void handleApply()}
                className="rounded-full bg-white px-3 py-1.5 text-footnote font-medium text-slate-900 cursor-pointer disabled:opacity-50"
              >
                确认保存
              </button>
            ) : null}
          </div>
          {preview ? (
            <div
              className="space-y-1 rounded-xl p-2.5 font-mono text-caption"
              style={{
                background: "rgba(251,191,36,0.18)",
                border: "1px solid rgba(253,230,138,0.35)",
              }}
            >
              {(preview.records ?? []).map((entry) => (
                <div
                  key={entry.field}
                >{`${entry.field}: ${entry.before ?? "∅"} → ${entry.after}`}</div>
              ))}
            </div>
          ) : null}
          {statusMsg ? (
            <div
              className="rounded-xl px-2.5 py-1.5 text-caption"
              style={{ background: "rgba(255,255,255,0.16)" }}
            >
              {statusMsg}
            </div>
          ) : null}
        </div>
      </div>
    );
    return props.inline ? renderSkyShell(h, null, content, "my-2 shadow-lg") : content;
  };
}
