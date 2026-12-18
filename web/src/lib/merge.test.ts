import { describe, expect, it } from "vitest";
import { pendingCount, upsertById } from "./merge";

describe("upsertById", () => {
  it("appends new rows and replaces existing ones in place", () => {
    const items = [
      { id: "a", n: 1 },
      { id: "b", n: 1 },
    ];
    const added = upsertById(items, { id: "c", n: 1 });
    expect(added.map((data) => data.id)).toEqual(["a", "b", "c"]);
    const rep = upsertById(items, { id: "a", n: 2 });
    expect(rep).toEqual([
      { id: "a", n: 2 },
      { id: "b", n: 1 },
    ]);
    expect(items[0].n).toBe(1);
  });
  it("returns the same array for identical rows", () => {
    const items = [{ id: "a", n: 1 }];
    expect(upsertById(items, { id: "a", n: 1 })).toBe(items);
  });
});

describe("pendingCount", () => {
  it("prefers the local count when tracked, even if zero", () => {
    expect(pendingCount({ pending_permissions: 2 }, [])).toBe(0);
    expect(pendingCount({ pending_permissions: 0 }, ["r1"])).toBe(1);
  });
  it("falls back to the pushed row", () => {
    expect(pendingCount({ pending_permissions: 3 }, undefined)).toBe(3);
    expect(pendingCount({}, undefined)).toBe(0);
  });
});
