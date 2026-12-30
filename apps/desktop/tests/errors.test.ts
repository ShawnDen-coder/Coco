import { describe, expect, it } from "vitest";
import { getErrorMessage, isUnauthorizedError } from "../renderer/lib/errors";
import { isSafeHttpUrl } from "../renderer/lib/utils";

describe("web errors and url helpers", () => {
  it("extracts readable error messages with fallback", () => {
    expect(getErrorMessage(new Error("failed"), "fallback")).toBe("failed");
    expect(getErrorMessage("oops", "fallback")).toBe("oops");
    expect(getErrorMessage({}, "fallback")).toBe("fallback");
  });

  it("detects UNAUTHORIZED errors", () => {
    expect(isUnauthorizedError({ code: "UNAUTHORIZED" })).toBe(true);
    expect(isUnauthorizedError({ code: "NOT_FOUND" })).toBe(false);
    expect(isUnauthorizedError(new Error("x"))).toBe(false);
  });

  it("validates http/https URLs safely", () => {
    expect(isSafeHttpUrl("https://example.com")).toBe(true);
    expect(isSafeHttpUrl("http://localhost:3000/a")).toBe(true);
    expect(isSafeHttpUrl("/relative", "http://localhost:3000")).toBe(true);
    expect(isSafeHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeHttpUrl("file:///etc/passwd")).toBe(false);
    expect(isSafeHttpUrl("not a url")).toBe(false);
  });
});
