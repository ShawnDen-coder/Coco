import { describe, expect, it } from "vitest";
import { safeEqual } from "../src/auth.js";
import { createLocalAuthPort } from "../src/domain/auth.js";
import {
  AppError,
  ConnectorError,
  connectorErrorToAppError,
  isAppError,
  isConnectorError,
  toErrorMessage,
} from "../src/errors.js";

describe("AppError and toErrorMessage", () => {
  it("carries semantic error code, message, cause, and type guard", () => {
    const cause = new Error("root");
    const err = new AppError("NOT_FOUND", "Model missing", { cause });

    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("AppError");
    expect(err.code).toBe("NOT_FOUND");
    expect(err.message).toBe("Model missing");
    expect(err.cause).toBe(cause);
    expect(isAppError(err)).toBe(true);
    expect(isAppError(new Error("plain"))).toBe(false);
    expect(isAppError("text")).toBe(false);
  });

  it("normalizes unknown thrown values", () => {
    expect(toErrorMessage(new Error("boom"))).toBe("boom");
    expect(toErrorMessage("plain")).toBe("plain");
    expect(toErrorMessage(null, "fallback")).toBe("fallback");
    expect(toErrorMessage(new Error(""), "fallback")).toBe("fallback");
    expect(toErrorMessage(new Error(""))).toBe("Unexpected error");
  });
});

describe("ConnectorError", () => {
  it("constructs and identifies ConnectorError instances", () => {
    const cause = new Error("socket closed");
    const err = new ConnectorError("rate_limit", "alpha", "429", {
      retryAfterMs: 250,
      cause,
    });

    expect(err).toBeInstanceOf(Error);
    expect(err.name).toBe("ConnectorError");
    expect(err.kind).toBe("rate_limit");
    expect(err.system).toBe("alpha");
    expect(err.retryAfterMs).toBe(250);
    expect(err.cause).toBe(cause);
    expect(isConnectorError(err)).toBe(true);
    expect(isConnectorError(new AppError("INTERNAL", "nope"))).toBe(false);
  });

  it("maps every ConnectorErrorKind to the expected AppErrorCode with cause preserved", () => {
    const cases = [
      ["auth_failed", "UNAUTHORIZED"],
      ["client_error", "BAD_REQUEST"],
      ["rate_limit", "CONFLICT"],
      ["unavailable", "CONFLICT"],
      ["unknown_outcome", "CONFLICT"],
      ["timeout", "INTERNAL"],
      ["transient", "INTERNAL"],
    ] as const;

    for (const [kind, expectedCode] of cases) {
      const source = new ConnectorError(kind, "alpha", `err:${kind}`);
      const mapped = connectorErrorToAppError(source);
      expect(mapped).toBeInstanceOf(AppError);
      expect(mapped.code).toBe(expectedCode);
      expect(mapped.message).toBe(`err:${kind}`);
      expect(mapped.cause).toBe(source);
    }
  });
});

describe("auth helpers", () => {
  it("compares tokens in constant time and checks Bearer/Cookie", () => {
    expect(safeEqual("abc", "abc")).toBe(true);
    expect(safeEqual("abc", "abd")).toBe(false);
    expect(safeEqual("abc", "abcd")).toBe(false);

    const port = createLocalAuthPort("secret");
    expect(
      port.authenticate({ headers: new Headers({ authorization: "Bearer secret" }) }),
    ).toBeTruthy();
    expect(port.authenticate({ headers: new Headers(), cookieToken: "secret" })).toBeTruthy();
    expect(
      port.authenticate({
        headers: new Headers({ authorization: "Bearer wrong" }),
        cookieToken: "wrong",
      }),
    ).toBeNull();
  });
});
