import { renderToStaticMarkup } from "react-dom/server";
import { beforeAll, describe, expect, it, vi } from "vitest";

// The api client reads browser globals on import; the node test environment has none.
let html: (text: string) => string;
beforeAll(async () => {
  vi.stubGlobal("location", { search: "" });
  vi.stubGlobal("sessionStorage", { getItem: () => null });
  const { Mrkdwn } = await import("./Mrkdwn");
  html = (text) => renderToStaticMarkup(<Mrkdwn text={text} />);
});

describe("Mrkdwn", () => {
  it("keeps underscores inside words literal", () => {
    const out = html("CLONE_EVENTS_FROM_SETTLEMENT_WEB and snake_case_name");
    expect(out).not.toContain("<em>");
    expect(out).toContain("CLONE_EVENTS_FROM_SETTLEMENT_WEB");
  });
  it("italicizes _x_ at word boundaries", () => {
    expect(html("so _really_ good")).toContain("<em>really</em>");
    expect(html("(_really_), ok")).toContain("<em>really</em>");
    expect(html("_start_")).toContain("<em>start</em>");
  });
  it("attaches a skin tone to the previous emoji", () => {
    const out = html(":+1::skin-tone-2:");
    expect(out).toContain("1f44d-1f3fb");
    expect(out.match(/<img/g)).toHaveLength(1);
  });
});
