import { beforeAll, describe, expect, it, vi } from "vitest";

type Usage = typeof import("./usage");
let usage: Usage;
beforeAll(async () => {
  vi.stubGlobal("location", { search: "" });
  usage = await import("./usage");
});

/** Just enough of an Element for controlLabel. */
function el(attrs: Record<string, string>, text = "", region?: Record<string, string>): Element {
  const parent = {
    closest: () => (region ? { getAttribute: (text: string) => region[text] ?? null } : null),
  };
  return {
    getAttribute: (text: string) => attrs[text] ?? null,
    textContent: text,
    tagName: attrs.tag ?? "BUTTON",
    parentElement: parent,
  } as unknown as Element;
}

describe("usage", () => {
  it("names views by feature, never by id", () => {
    expect(usage.viewOfPath("/")).toBe("overview");
    expect(usage.viewOfPath("/l/dbe2247334")).toBe("slack");
    expect(usage.viewOfPath("/p/c1669/memory")).toBe("project/memory");
    expect(usage.viewOfPath("/p/c1669")).toBe("project/overview");
    expect(usage.viewOfPath("/k/Delta%3APROJ-1")).toBe("ticket");
    expect(usage.viewOfPath("/settings")).toBe("settings");
  });

  it("names requests without their ids", () => {
    expect(usage.requestName("GET /sessions/c1669ab/events?since=4")).toBe(
      "GET /sessions/:id/events",
    );
    expect(usage.requestName("POST /slack/notes/read")).toBe("POST /slack/notes/read");
    expect(usage.requestName("rpc slack.history")).toBe("rpc slack.history");
  });

  it("labels controls without their content", () => {
    expect(usage.controlLabel(el({ "aria-label": "Mark as read" }, "✓"))).toBe("Mark as read");
    expect(usage.controlLabel(el({}, "Backlog", { "aria-label": "Jira view" }))).toBe(
      "Jira view › Backlog",
    );
    // A row whose text is a message or a title says only what it was.
    expect(
      usage.controlLabel(
        el({ role: "button" }, "Hey, can you look at the rollback plan before we ship tomorrow?"),
      ),
    ).toBe("(button)");
    // Counts and ids don't split one control into many.
    expect(usage.controlLabel(el({ "aria-label": "3 unread in 12 chats" }))).toBe(
      "# unread in # chats",
    );
    expect(usage.controlLabel(el({ "data-track": "Composer send", "aria-label": "Send" }))).toBe(
      "Composer send",
    );
    // What it says beats its tooltip; the tooltip names icon-only controls.
    expect(
      usage.controlLabel(el({ title: "Grouped by workstream and ticket", role: "radio" }, "Tree")),
    ).toBe("Tree");
    expect(usage.controlLabel(el({ title: "Refresh" }, ""))).toBe("Refresh");
  });
});
