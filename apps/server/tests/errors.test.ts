import { describe, expect, it } from "vitest";
import { isRequestAuthenticated, safeEqual } from "../src/auth.js";
import { AppError, toErrorMessage } from "../src/errors.js";

describe("AppError and toErrorMessage", () => {
  it("carries semantic error code and message", () => {
    const err = new AppError("NOT_FOUND", "Model missing");
    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("AppError");
    expect(err.code).toBe("NOT_FOUND");
    expect(err.message).toBe("Model missing");
  });

  it("normalizes unknown thrown values", () => {
    expect(toErrorMessage(new Error("boom"))).toBe("boom");
    expect(toErrorMessage("plain")).toBe("plain");
    expect(toErrorMessage(null, "fallback")).toBe("fallback");
    expect(toErrorMessage(new Error(""), "fallback")).toBe("fallback");
  });
});

describe("auth helpers", () => {
  it("compares tokens in constant time and checks Bearer/Cookie", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);

    expect(isRequestAuthenticated("Bearer secret", undefined, "secret")).toBe(true);
    expect(isRequestAuthenticated(undefined, "secret", "secret")).toBe(true);
    expect(isRequestAuthenticated("Bearer wrong", "wrong", "secret")).toBe(false);
  });
});
