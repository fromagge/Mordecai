import { describe, expect, it } from "vitest";
import { rem } from "./css";
import { escapeHtml } from "./html";
import { formatMoney, formatPrice, formatSmallMoney } from "./number";
import { capitalize } from "./text";
import { mediaClock, minutesUntilLabel } from "./time";

describe("format helpers", () => {
  it("formats money, rem and media clocks", () => {
    expect(formatMoney(1.5)).toBe("$1.50");
    expect(formatSmallMoney(0.04)).toBe("$0.04");
    expect(formatSmallMoney(0.002)).toBe("<$0.01");
    expect(formatSmallMoney(0)).toBe("$0.00");
    expect(formatSmallMoney(-0.2)).toBe("-$0.20");
    expect(formatPrice(0.006)).toBe("$0.006");
    expect(formatPrice(0.2)).toBe("$0.20");
    expect(rem(24)).toBe("1.5rem");
    expect(mediaClock(187_000)).toBe("3:07");
    expect(mediaClock()).toBe("0:00");
  });
  it("labels waits in minutes and hours", () => {
    expect(minutesUntilLabel(10)).toBe("1 min");
    expect(minutesUntilLabel(125 * 60_000)).toBe("2 h 5 min");
    expect(minutesUntilLabel(120 * 60_000)).toBe("2 h");
  });
  it("escapes markup characters", () => {
    expect(escapeHtml("a<b>&c")).toBe("a&lt;b&gt;&amp;c");
  });
});

describe("capitalize", () => {
  it("upper-cases the first letter only", () => {
    expect(capitalize("just now")).toBe("Just now");
    expect(capitalize("3 running")).toBe("3 running");
    expect(capitalize("")).toBe("");
  });
});
