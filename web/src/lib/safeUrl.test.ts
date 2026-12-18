import { describe, expect, it } from "vitest";
import { safeHref } from "./safeUrl";

describe("safeHref", () => {
  it("keeps web, mail and in-app links", () => {
    for (const text of [
      "https://github.com/a/b/pull/1",
      "http://192.168.10.8:47989",
      "mailto:me@example.com",
      "/s/abc",
      "#top",
    ])
      expect(safeHref(text)).toBe(text);
  });
  it("drops script and local schemes", () => {
    for (const text of [
      "javascript:alert(1)",
      " JavaScript:alert(1)",
      "data:text/html,<script>",
      "vbscript:x",
      "file:///etc/passwd",
      "//evil.example/x",
      "",
      undefined,
    ])
      expect(safeHref(text)).toBeUndefined();
  });
});
