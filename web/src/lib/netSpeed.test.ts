import { beforeEach, describe, expect, it } from "vitest";
import {
  getNetSpeed,
  initialNetState,
  judge,
  reportRtt,
  resetNetSpeed,
  step,
  subscribeNetSpeed,
  throughputMbps,
} from "./netSpeed";

describe("judge", () => {
  it("is good on a LAN", () => {
    expect(judge({ rttMs: 10, downlinkMbps: 100, saveData: false })).toBe("good");
  });
  it("is bad on high rtt, low downlink, saveData or non-4g", () => {
    expect(judge({ rttMs: 200 })).toBe("bad");
    expect(judge({ downlinkMbps: 1.2 })).toBe("bad");
    expect(judge({ rttMs: 10, saveData: true })).toBe("bad");
    expect(judge({ effectiveType: "3g" })).toBe("bad");
  });
  it("says nothing without data", () => {
    expect(judge({})).toBeNull();
  });
});

describe("step hysteresis", () => {
  const settled = { speed: "fast" as const, bad: 0, good: 3, decided: true };
  it("the first sample decides at once", () => {
    expect(step(initialNetState, "bad").speed).toBe("slow");
    expect(step(initialNetState, "good").speed).toBe("fast");
  });
  it("goes slow after two bad samples", () => {
    let st = step(settled, "bad");
    expect(st.speed).toBe("fast");
    st = step(st, "bad");
    expect(st.speed).toBe("slow");
  });
  it("a good sample resets the bad streak", () => {
    let st = step(settled, "bad");
    st = step(st, "good");
    st = step(st, "bad");
    expect(st.speed).toBe("fast");
  });
  it("needs three good samples in a row to recover", () => {
    let st = step(step(settled, "bad"), "bad");
    st = step(st, "good");
    st = step(st, "good");
    expect(st.speed).toBe("slow");
    st = step(st, "bad");
    st = step(st, "good");
    st = step(st, "good");
    expect(st.speed).toBe("slow");
    st = step(st, "good");
    expect(st.speed).toBe("fast");
  });
  it("ignores empty verdicts", () => {
    expect(step(initialNetState, null)).toBe(initialNetState);
  });
});

describe("throughputMbps", () => {
  it("ignores small or cached responses", () => {
    expect(throughputMbps(1000, 50)).toBeUndefined();
    expect(throughputMbps(0, 50)).toBeUndefined();
  });
  it("computes megabits per second", () => {
    // 1,000,000 bytes in 1000 ms = 8 Mbps
    expect(throughputMbps(1_000_000, 1000)).toBeCloseTo(8);
  });
});

describe("classifier", () => {
  beforeEach(resetNetSpeed);
  it("first ping decides, then needs streaks to flip, notifies", () => {
    const seen: string[] = [];
    const off = subscribeNetSpeed((st) => seen.push(st));
    expect(getNetSpeed()).toBe("fast");
    reportRtt(20);
    reportRtt(400);
    expect(getNetSpeed()).toBe("fast");
    reportRtt(400);
    expect(getNetSpeed()).toBe("slow");
    reportRtt(20);
    reportRtt(20);
    reportRtt(20);
    expect(getNetSpeed()).toBe("fast");
    expect(seen).toEqual(["slow", "fast"]);
    off();
  });
});
