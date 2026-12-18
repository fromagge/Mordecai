import { describe, expect, it } from "vitest";
import { localizeResets, nextWallTime } from "./limitText";
import { isHandoffResend, stripHandoff } from "./userMessages";

describe("limit text", () => {
  it("finds the next reset in the named zone", () => {
    const at = Date.UTC(2026, 10, 13, 12, 0);
    expect(nextWallTime(16, 40, "UTC", at)).toBe(Date.UTC(2026, 10, 13, 16, 40));
    expect(nextWallTime(9, 0, "UTC", at)).toBe(Date.UTC(2026, 10, 14, 9, 0));
    expect(nextWallTime(16, 40, "America/New_York", at)).toBe(Date.UTC(2026, 10, 13, 21, 40));
  });
  it("drops the zone and keeps the rest", () => {
    const out = localizeResets("You've hit your 5-hour limit · resets 4:40pm (UTC)", Date.now());
    expect(out).toMatch(/^You've hit your 5-hour limit · resets \d/);
    expect(out).not.toContain("UTC");
    expect(localizeResets("resets soon", 0)).toBe("resets soon");
  });
  it("spots the hub's handoff resend", () => {
    const text = "↪ Claude hit its usage limit (back 4:40 PM). Continuing on Codex.\n\nGo";
    expect(isHandoffResend(text)).toBe(true);
    expect(stripHandoff(text)).toBe("Go");
    expect(isHandoffResend("Go")).toBe(false);
  });
});
