export function objectSchema(validate) {
  return {
    safeParse(value) {
      const result = validate(value ?? {});
      if (!result.ok) return { success: false, error: { message: result.message } };
      return { success: true, data: result.data };
    },
  };
}
