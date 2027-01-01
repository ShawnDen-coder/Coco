// Keep the stored UI projection independent of the provider-facing JSON. Never splice JSON or
// truncate a reference: consumers must be able to parse it and recover the original snapshot.
function encode(value: unknown, limit: number) {
  try {
    const text = JSON.stringify(value);
    if (text && Buffer.byteLength(text) <= limit) return text;
  } catch {
    /* Non-JSON plugin payloads must not turn settled outcomes into execution failures. */
  }
  return undefined;
}

export function toolReceipt(
  model: Record<string, unknown>,
  details: Record<string, unknown> = model,
) {
  const { outcome, dataRef, hasMore, ok } = model;
  const minimal = { outcome, dataRef, hasMore, ok, truncated: true };
  const fallback = encode(minimal, 2048) ? minimal : { truncated: true };
  const compact = {
    ...fallback,
    summary: model.summary,
    summaryText: model.summaryText,
    recoveryHint: model.recoveryHint,
    meta: model.meta,
    availableWidgets: model.availableWidgets,
  };
  const text = encode(model, 8192) ?? encode(compact, 8192) ?? JSON.stringify(fallback);
  const ui = { ...fallback, uiHint: details.uiHint, recoveryHint: details.recoveryHint };
  return {
    content: [{ type: "text" as const, text }],
    details: encode(details, 16384) ? details : encode(ui, 16384) ? ui : fallback,
  };
}
