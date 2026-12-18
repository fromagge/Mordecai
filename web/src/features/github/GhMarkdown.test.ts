import { describe, expect, it, vi } from "vitest";
import { ghAgo, ghHtmlToMd, splitDetails } from "./GhMarkdown";

describe("ghHtmlToMd", () => {
  it("turns GitHub's inline HTML into markdown and keeps code spans", () => {
    expect(
      ghHtmlToMd(
        '<strong>Issues</strong> <code>0 issues</code> `<coverage of head>` <a id="x" />ok',
      ),
    ).toBe("**Issues** `0 issues` `<coverage of head>` ok");
    expect(
      ghHtmlToMd(
        '<a href="https://a.example">' +
          '<img src="https://i.example/l.png" width="100px" align="right"/></a>',
      ),
    ).toBe('[![](https://i.example/l.png "gh:100px:right")](https://a.example)');
  });
});

describe("splitDetails", () => {
  it("splits nested details, alerts and plain runs", () => {
    const parts = splitDetails(
      "Intro\n<details><summary><b>S</b></summary>\n\nBody\n" +
        "<details open><summary>In</summary>x</details>\n</details>\n" +
        "> [!WARNING]\n> Careful",
    );
    expect(parts).toEqual([
      { md: "Intro\n" },
      {
        summary: "<b>S</b>",
        open: false,
        body: [{ md: "\n\nBody\n" }, { summary: "In", open: true, body: [{ md: "x" }] }],
      },
      { alert: "warning", md: "Careful" },
    ]);
  });
});

describe("ghAgo", () => {
  it("rounds like GitHub's relative-time", () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-10-30T12:00:00Z"));
    expect(ghAgo("2026-10-30T11:59:40Z")).toBe("now");
    expect(ghAgo("2026-10-30T11:30:00Z")).toBe("30 minutes ago");
    expect(ghAgo("2026-10-29T13:00:00Z")).toBe("yesterday");
    expect(ghAgo("2026-09-18T12:00:00Z")).toBe("on Sep 18");
    vi.useRealTimers();
  });
});
