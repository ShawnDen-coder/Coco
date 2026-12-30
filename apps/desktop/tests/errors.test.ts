import { describe, expect, it } from "vitest";
import { getErrorMessage, hasErrorCode } from "../renderer/lib/errors";
import { isExternalHttpUrl } from "../shared/external-url";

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
    expect(isExternalHttpUrl("https://example.com")).toBe(true);
    expect(isExternalHttpUrl("http://localhost:3000/a")).toBe(true);
    expect(isExternalHttpUrl("/relative")).toBe(false);
    expect(isExternalHttpUrl("javascript:alert(1)")).toBe(false);
    expect(isExternalHttpUrl("file:///etc/passwd")).toBe(false);
    expect(isExternalHttpUrl("https://")).toBe(false);
    expect(isExternalHttpUrl("not a url")).toBe(false);
  });
});
