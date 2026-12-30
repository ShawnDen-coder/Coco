import { describe, expect, it } from "vitest";
import { isExternalHttpUrl } from "../shared/external-url";

describe("isExternalHttpUrl", () => {
  it("accepts valid http and https URLs", () => {
    expect(isExternalHttpUrl("https://github.com/ShawnDen-coder/Coco")).toBe(true);
    expect(isExternalHttpUrl("http://127.0.0.1:8080/health")).toBe(true);
    expect(isExternalHttpUrl("HTTPS://example.com/path?a=1")).toBe(true);
  });

  it("rejects non-http schemes, relative paths, and malformed URLs", () => {
    for (const url of [
      "javascript:alert(1)",
      "data:text/html,<script>alert(1)</script>",
      "file:///etc/passwd",
      "coco://app/index.html",
      "/relative/path",
      "../escape",
      "",
      "http://[invalid",
    ]) {
      expect(isExternalHttpUrl(url), `Expected false for "${url}"`).toBe(false);
    }
  });
});
