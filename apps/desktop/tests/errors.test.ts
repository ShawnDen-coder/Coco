import { describe, expect, it } from "vitest";
import { getErrorMessage, hasErrorCode } from "../renderer/lib/errors";
import { isSafeHttpUrl } from "../renderer/lib/utils";

describe("renderer errors and URL helpers", () => {
  it("extracts readable error messages with fallback", () => {
    expect(getErrorMessage(new Error("failed"), "fallback")).toBe("failed");
    expect(getErrorMessage("oops", "fallback")).toBe("oops");
    expect(getErrorMessage({}, "fallback")).toBe("fallback");
  });

  it("matches RPC codes without relying on message text", () => {
    expect(hasErrorCode({ code: "NOT_FOUND" }, "NOT_FOUND")).toBe(true);
    expect(hasErrorCode({ code: "CONFLICT" }, "NOT_FOUND")).toBe(false);
    expect(hasErrorCode(new Error("NOT_FOUND"), "NOT_FOUND")).toBe(false);
  });

  it("validates http/https URLs safely", () => {
    expect(isSafeHttpUrl("https://example.com")).toBe(true);
    expect(isSafeHttpUrl("http://localhost:3000/a")).toBe(true);
    expect(isSafeHttpUrl("/relative", "coco://app")).toBe(false);
    expect(isSafeHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isSafeHttpUrl("file:///etc/passwd")).toBe(false);
    expect(isSafeHttpUrl("not a url")).toBe(false);
  });
});
