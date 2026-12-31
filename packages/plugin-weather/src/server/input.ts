export type RawInput = Record<string, unknown>;
export type Validation<T> = { ok: true; data: T } | { ok: false; message: string };

export function objectSchema<T>(validate: (input: RawInput) => Validation<T>) {
  return {
    safeParse(value: unknown) {
      const result = validate(value && typeof value === "object" ? (value as RawInput) : {});
      if (!result.ok) return { success: false as const, error: { message: result.message } };
      return { success: true as const, data: result.data };
    },
  };
}
