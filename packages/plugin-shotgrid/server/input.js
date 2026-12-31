import { FIELD_NAME_RE, FIELD_PATH_RE } from "../contract.js";

export function parseFieldPathList(raw, label) {
  if (raw === undefined || raw === null) return { ok: true, data: [] };
  if (!Array.isArray(raw)) return { ok: false, message: `${label} 必须是字符串数组` };
  const result = [];
  for (const item of raw) {
    if (typeof item !== "string" || !FIELD_PATH_RE.test(item)) {
      return { ok: false, message: `非法 ${label} 字段路径: "${String(item)}"` };
    }
    result.push(item);
  }
  return { ok: true, data: result };
}

export function isPositiveInt(value) {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function objectSchema(validate) {
  return {
    safeParse(value) {
      const result = validate(value ?? {});
      if (!result.ok) {
        return { success: false, error: { message: result.message } };
      }
      return { success: true, data: result.data };
    },
  };
}

export function normalizeFieldData(rawData) {
  if (!rawData || typeof rawData !== "object" || Array.isArray(rawData)) {
    return { ok: false, message: "data 必须是字段键值对对象" };
  }
  const clean = {};
  for (const [key, value] of Object.entries(rawData)) {
    if (
      !FIELD_NAME_RE.test(key) ||
      ["type", "id", "constructor", "prototype", "__proto__"].includes(key)
    ) {
      return { ok: false, message: `非法字段名: "${key}"` };
    }
    clean[key] = value;
  }
  if (!Object.keys(clean).length) return { ok: false, message: "请至少提供一个可写字段" };
  return { ok: true, data: clean };
}
