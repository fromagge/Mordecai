import { describe, expect, it } from "vitest";
import { awaySummary, sinceLabel } from "@/features/slack/catchUp";
import type { SlackInboxItem } from "@/types";

let countItem = 0;
const item = (
  node_id: string,
  kind: SlackInboxItem["kind"],
  at: string,
  read = false,
): SlackInboxItem => ({
  id: ++countItem,
  node_id,
  kind,
  channel: "C1",
  ts: "1",
  note: { kind, channel: "C1" },
  read,
  created_at: at,
});

describe("away summary", () => {
  const since = Date.parse("2026-11-01T10:00:00Z");
  const items = [
    item("gamma", "dm", "2026-11-01T10:05:00Z"),
    item("gamma", "dm", "2026-11-01T11:00:00Z"),
    item("gamma", "thread", "2026-11-01T10:30:00Z"),
    item("beta", "mention", "2026-11-01T10:10:00Z"),
    item("beta", "mention", "2026-11-01T09:00:00Z"),
    item("team", "dm", "2026-11-01T10:20:00Z", true),
  ];
  const { fresh, groups } = awaySummary(items, since);
  it("keeps unread notes from after leaving, newest first", () =>
    expect(fresh.map((i) => i.created_at)).toEqual([
      "2026-11-01T11:00:00Z",
      "2026-11-01T10:30:00Z",
      "2026-11-01T10:10:00Z",
      "2026-11-01T10:05:00Z",
    ]));
  it("sums up each machine, busiest first", () =>
    expect(groups).toEqual([
      { nodeId: "gamma", count: 3, text: "2 DMs, 1 thread reply" },
      { nodeId: "beta", count: 1, text: "1 mention" },
    ]));
});

describe("since label", () => {
  const now = new Date(2026, 10, 12, 15, 0).getTime();
  it("names the day unless it is today", () => {
    expect(sinceLabel(new Date(2026, 10, 12, 9, 0).getTime(), now)).not.toMatch(/yesterday/);
    expect(sinceLabel(new Date(2026, 10, 11, 14, 53).getTime(), now)).toMatch(/^yesterday /);
    expect(sinceLabel(new Date(2026, 10, 9, 14, 53).getTime(), now)).toMatch(/^Mon /);
    expect(sinceLabel(new Date(2026, 9, 5, 14, 53).getTime(), now)).toMatch(/^Oct 5, /);
  });
});
