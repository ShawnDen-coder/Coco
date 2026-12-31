import { FIELD_NAME_RE, FIELD_PATH_RE } from "../contract.js";

export type Validation<T> = { ok: true; data: T } | { ok: false; message: string };
export type RawInput = Record<string, unknown>;
export function parseFieldPathList(raw: unknown, label: string): Validation<string[]> {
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

export function isPositiveInt(value: unknown): value is number {
  return typeof value === "number" && Number.isSafeInteger(value) && value > 0;
}

export function objectSchema<T>(validate: (raw: RawInput) => Validation<T>) {
  return {
    safeParse(value: unknown = {}) {
      if (!value || typeof value !== "object" || Array.isArray(value))
        return { success: false as const, error: { message: "请输入参数对象" } };
      const result = validate(value as RawInput);
      if (!result.ok) {
        return { success: false as const, error: { message: result.message } };
      }
      return { success: true as const, data: result.data };
    },
  };
}

export function normalizeFieldData(rawData: unknown): Validation<RawInput> {
  if (!rawData || typeof rawData !== "object" || Array.isArray(rawData)) {
    return { ok: false, message: "data 必须是字段键值对对象" };
  }
  const clean: RawInput = {};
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
