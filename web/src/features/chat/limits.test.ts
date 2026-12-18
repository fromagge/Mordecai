import { describe, expect, it } from "vitest";
import { limitNote, limitNotes } from "./limits";
import type { LimitAgent } from "@/types";

const now = Date.parse("2026-11-01T00:00:00Z");
const agent = (over: Partial<LimitAgent>): LimitAgent => ({
  node_id: "team",
  agent: "claude-team",
  kind: "claude",
  projects: ["p"],
  ...over,
});
const windows = (five: number, seven: number) => ({
  unifiedWindows: {
    five_hour: { utilization: five, resetsAt: now / 1000 + 3600 },
    seven_day: { utilization: seven, resetsAt: now / 1000 + 86400 },
  },
});

describe("limit notes", () => {
  it("stays quiet below 70%", () =>
    expect(limitNote(agent({ limits: windows(0.2, 0.6) }), now)).toBeUndefined());
  it("names the fullest window", () =>
    expect(limitNote(agent({ limits: windows(0.2, 0.73) }), now)).toMatchObject({
      text: "Claude weekly's at 73%",
      weekly: true,
    }));
  it("says the 5-hour window plainly", () =>
    expect(limitNote(agent({ limits: windows(0.73, 0.2) }), now)).toMatchObject({
      text: "Claude's at 73%",
      weekly: false,
    }));
  it("ignores windows that already reset", () =>
    expect(
      limitNote(
        agent({
          limits: { unifiedWindows: { seven_day: { utilization: 1, resetsAt: now / 1000 - 1 } } },
        }),
        now,
      ),
    ).toBeUndefined());
  it("puts limited before held before high", () => {
    const notes = limitNotes(
      {
        reserve: 80,
        agents: [
          agent({ agent: "a", limits: windows(0.9, 0.1) }),
          agent({
            agent: "b",
            hold: { retry_at: "2026-11-04T11:00:00Z", message: "7-day limit at 82%" },
            limits: windows(0.1, 0.82),
          }),
          agent({
            agent: "c",
            pause: { retry_at: "2026-11-04T11:00:00Z", message: "weekly limit" },
          }),
        ],
      },
      now,
    );
    expect(notes.map((note) => [note.agent.agent, note.level])).toEqual([
      ["c", "limited"],
      ["b", "held"],
      ["a", "high"],
    ]);
  });
});
