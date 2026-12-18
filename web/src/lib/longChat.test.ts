import { beforeEach, describe, expect, it, vi } from "vitest";
import { dismissLongChat, dismissedAt, formatTokens, longChatDue, meterTone } from "./longChat";

describe("long chat", () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => store.get(key) ?? null,
      setItem: (key: string, value: string) => void store.set(key, value),
    });
  });
  it("formats token counts", () => {
    expect(formatTokens(950)).toBe("950");
    expect(formatTokens(142_380)).toBe("142k");
    expect(formatTokens(1_250_000)).toBe("1.3M");
  });
  it("picks the meter tone", () => {
    expect(meterTone(64_000)).toBe("calm");
    expect(meterTone(130_000)).toBe("watch");
    expect(meterTone(150_000)).toBe("long");
  });
  it("shows the banner from 150k and again 100k after a dismissal", () => {
    expect(longChatDue(149_999, 0)).toBe(false);
    expect(longChatDue(150_000, 0)).toBe(true);
    dismissLongChat("a", 182_000);
    expect(dismissedAt("a")).toBe(182_000);
    expect(dismissedAt("b")).toBe(0);
    expect(longChatDue(240_000, dismissedAt("a"))).toBe(false);
    expect(longChatDue(282_000, dismissedAt("a"))).toBe(true);
  });
});
