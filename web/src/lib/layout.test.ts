import { beforeEach, describe, expect, it } from "vitest";
import {
  closeIn,
  closeOthers,
  closeToRight,
  emptyLayout,
  moveTab,
  normalize,
  openIn,
  parseKey,
  parseLayout,
  removeEverywhere,
  splitActive,
  tabFromPath,
  tabKey,
  tabPath,
  type Layout,
  type TabRef,
} from "./layout";
import { load, save } from "./util";

const callback = (id: string): TabRef => ({ kind: "session", id });
const keys = (layout: Layout) => layout.groups.map((group) => group.tabs.map(tabKey));

describe("layout operations", () => {
  it("opens tabs after the active one and focuses the group", () => {
    let openInItem = openIn(emptyLayout(), callback("a"));
    openInItem = openIn(openInItem, callback("b"));
    openInItem = openIn(
      { ...openInItem, groups: [{ ...openInItem.groups[0], active: "session:a" }] },
      callback("c"),
    );
    expect(keys(openInItem)).toEqual([["session:a", "session:c", "session:b"]]);
    expect(openInItem.groups[0].active).toBe("session:c");
  });

  it("opens to the side (second group), at most two groups", () => {
    let openInItem = openIn(openIn(emptyLayout(), callback("a")), callback("b"), 1);
    expect(keys(openInItem)).toEqual([["session:a"], ["session:b"]]);
    expect(openInItem.focus).toBe(1);
    openInItem = openIn(openInItem, callback("c"), 5);
    expect(openInItem.groups).toHaveLength(2);
    expect(keys(openInItem)[1]).toContain("session:c");
  });

  it("closing the last tab in a group collapses it and moves focus", () => {
    let openInItem = openIn(openIn(emptyLayout(), callback("a")), callback("b"), 1);
    openInItem = closeIn(openInItem, "session:b", 1);
    expect(keys(openInItem)).toEqual([["session:a"]]);
    expect(openInItem.focus).toBe(0);
    openInItem = openIn(openIn(emptyLayout(), callback("a")), callback("b"), 1);
    openInItem = closeIn({ ...openInItem, focus: 1 }, "session:a", 0);
    expect(keys(openInItem)).toEqual([["session:b"]]);
    expect(openInItem.focus).toBe(0);
  });

  it("closing the active tab activates its neighbour", () => {
    let reduceItem = [callback("a"), callback("b"), callback("c")].reduce(
      (acc, tabRef) => openIn(acc, tabRef),
      emptyLayout(),
    );
    reduceItem = closeIn(
      { ...reduceItem, groups: [{ ...reduceItem.groups[0], active: "session:b" }] },
      "session:b",
      0,
    );
    expect(reduceItem.groups[0].active).toBe("session:c");
  });

  it("moves tabs between groups (drag), splits, and reorders within a group", () => {
    let reduceItem = [callback("a"), callback("b"), callback("c")].reduce(
      (acc, tabRef) => openIn(acc, tabRef),
      emptyLayout(),
    );
    reduceItem = moveTab(reduceItem, "session:b", 0, 1);
    expect(keys(reduceItem)).toEqual([["session:a", "session:c"], ["session:b"]]);
    expect(reduceItem.focus).toBe(1);
    reduceItem = moveTab(reduceItem, "session:b", 1, 0, 0);
    expect(keys(reduceItem)).toEqual([["session:b", "session:a", "session:c"]]);
    reduceItem = moveTab(reduceItem, "session:b", 0, 0, 3);
    expect(keys(reduceItem)).toEqual([["session:a", "session:c", "session:b"]]);
    const one = openIn(emptyLayout(), callback("x"));
    expect(moveTab(one, "session:x", 0, 1)).toBe(one);
  });

  it("splitActive duplicates the active tab into the other group", () => {
    const splitActiveItem = splitActive(
      openIn(openIn(emptyLayout(), callback("a")), callback("b")),
    );
    expect(keys(splitActiveItem)).toEqual([["session:a", "session:b"], ["session:b"]]);
  });

  it("close others / to the right / remove everywhere", () => {
    const reduceItem = [callback("a"), callback("b"), callback("c"), callback("d")].reduce(
      (acc, tabRef) => openIn(acc, tabRef),
      emptyLayout(),
    );
    expect(keys(closeOthers(reduceItem, "session:b", 0))).toEqual([["session:b"]]);
    expect(keys(closeToRight(reduceItem, "session:b", 0))).toEqual([["session:a", "session:b"]]);
    const two = openIn(reduceItem, callback("e"), 1);
    const removeEverywhereItem = removeEverywhere(two, ["session:e", "session:d"]);
    expect(keys(removeEverywhereItem)).toEqual([["session:a", "session:b", "session:c"]]);
    expect(removeEverywhereItem.groups[0].active).toBe("session:c");
  });

  it("normalize clamps the ratio and focus", () => {
    const normalizeItem = normalize({
      groups: [{ tabs: [callback("a")] }, { tabs: [callback("b")] }],
      focus: 7,
      ratio: 2,
    });
    expect(normalizeItem.focus).toBe(1);
    expect(normalizeItem.ratio).toBe(0.8);
  });
});

describe("routes", () => {
  it("maps tabs to paths and back, including ticket ids with colons", () => {
    const tabRef: TabRef = { kind: "ticket", id: "p-win:MP-724" };
    expect(tabPath(tabRef)).toBe("/k/p-win%3AMP-724");
    expect(tabFromPath(tabPath(tabRef))).toEqual(tabRef);
    expect(tabFromPath("/s/abc")).toEqual(callback("abc"));
    expect(tabFromPath("/l/proj")).toEqual({ kind: "slack", id: "proj" });
    expect(tabFromPath("/settings")).toBeUndefined();
    expect(parseKey("ticket:p:MP-1")).toEqual({ kind: "ticket", id: "p:MP-1" });
    expect(parseKey("bogus:x")).toBeUndefined();
  });
});

describe("persistence", () => {
  const store: Record<string, string> = {};
  beforeEach(() => {
    for (const text of Object.keys(store)) delete store[text];
    (globalThis as any).localStorage = {
      getItem: (text: string) => store[text] ?? null,
      setItem: (text: string, textItem: string) => {
        store[text] = textItem;
      },
      removeItem: (text: string) => {
        delete store[text];
      },
    };
  });

  it("round-trips through localStorage", () => {
    const openInItem = openIn(
      openIn(openIn(emptyLayout(), callback("a")), { kind: "term", id: "t1" }),
      { kind: "workstream", id: "ws" },
      1,
    );
    save("sw.layout", { ...openInItem, ratio: 0.35 });
    const back = parseLayout(load("sw.layout", null));
    expect(back).toEqual({ ...openInItem, ratio: 0.35 });
  });

  it("migrates the old flat tab list and drops junk", () => {
    save("sw.tabs", [
      callback("a"),
      { kind: "nope", id: "x" },
      { kind: "term" },
      { kind: "term", id: "t" },
    ]);
    const parseLayoutItem = parseLayout(load("sw.layout", null), load("sw.tabs", null));
    expect(keys(parseLayoutItem)).toEqual([["session:a", "term:t"]]);
    expect(parseLayoutItem.groups[0].active).toBe("session:a");
  });

  it("survives corrupt data", () => {
    store["sw.layout"] = "{not json";
    expect(parseLayout(load("sw.layout", null))).toEqual(emptyLayout());
    expect(
      parseLayout({ groups: [{ tabs: "x" }, null, { tabs: [] }], focus: "2", ratio: "x" }),
    ).toEqual(emptyLayout());
  });
});

describe("replaceTab", () => {
  it("swaps a draft tab for its session in place and keeps it active", async () => {
    const { replaceTab, openIn, emptyLayout } = await import("./layout");
    let openInItem = openIn(emptyLayout(), { kind: "project", id: "p1" });
    openInItem = openIn(openInItem, { kind: "new", id: "p1" });
    openInItem = openIn(openInItem, { kind: "session", id: "a" });
    openInItem = openIn(openInItem, { kind: "new", id: "p1" });
    const replaceTabItem = replaceTab(openInItem, "new:p1", { kind: "session", id: "s9" });
    expect(replaceTabItem.groups[0].tabs.map((tab) => `${tab.kind}:${tab.id}`)).toEqual([
      "project:p1",
      "session:s9",
      "session:a",
    ]);
    expect(replaceTabItem.groups[0].active).toBe("session:s9");
  });
});

describe("project sections", () => {
  it("keeps one project tab while changing its deep-linked section", () => {
    const memory: TabRef = { kind: "project", id: "p:one", section: "memory" };
    expect(tabPath(memory)).toBe("/p/p%3Aone/memory");
    expect(tabFromPath(tabPath(memory))).toEqual(memory);
    expect(tabFromPath("/p/p/settings")).toEqual({ kind: "project", id: "p", section: "settings" });
    expect(tabFromPath("/p/p/unknown")).toBeUndefined();
    const openInItem = openIn(openIn(emptyLayout(), { kind: "project", id: "p:one" }), memory);
    expect(openInItem.groups[0].tabs).toEqual([memory]);
    expect(openInItem.groups[0].active).toBe("project:p:one");
    expect(splitActive(openInItem).groups[1].tabs).toEqual([memory]);
  });

  it("redirects old memory paths and migrates and deduplicates saved memory tabs", () => {
    const memory: TabRef = { kind: "project", id: "p", section: "memory" };
    expect(tabFromPath("/m/p")).toEqual(memory);
    expect(tabPath({ kind: "memory", id: "p" })).toBe("/p/p/memory");
    for (const tabs of [
      [
        { kind: "project", id: "p" },
        { kind: "memory", id: "p" },
      ],
      [
        { kind: "memory", id: "p" },
        { kind: "project", id: "p" },
      ],
    ]) {
      const parseLayoutItem = parseLayout({
        groups: [{ tabs, active: "memory:p" }],
        focus: 0,
        ratio: 0.5,
      });
      expect(parseLayoutItem.groups[0]).toEqual({ tabs: [memory], active: "project:p" });
      expect(parseLayout(parseLayoutItem)).toEqual(parseLayoutItem);
    }
    expect(parseLayout(null, [{ kind: "memory", id: "p" }]).groups[0].tabs).toEqual([memory]);
  });
});
