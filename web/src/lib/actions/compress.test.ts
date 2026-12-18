import { describe, expect, it } from "vitest";
import { emptyLayout, openIn, replaceTab } from "@/lib/layout";

describe("compress", () => {
  it("moves an open tab to the replacement chat", () => {
    const open = openIn(emptyLayout(), { kind: "session", id: "old" });
    const next = replaceTab(open, "session:old", { kind: "session", id: "new" });
    expect(next.groups[0].tabs).toEqual([{ kind: "session", id: "new" }]);
    expect(next.groups[0].active).toBe("session:new");
  });
});
