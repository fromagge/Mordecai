import { describe, expect, it } from "vitest";
import { activeMention, resolveMentions } from "./mentions";

describe("resolveMentions", () => {
  const picked = new Map([
    ["Ana Lopez", "<@U1>"],
    ["Ana", "<@U2>"],
    ["here", "<!here>"],
  ]);
  it("swaps picked names, longest first, and leaves other @text alone", () => {
    expect(resolveMentions("hi @Ana Lopez and @Ana, @here and @bob", picked)).toBe(
      "hi <@U1> and <@U2>, <!here> and @bob",
    );
  });
  it("does not match a longer word", () => {
    expect(resolveMentions("@Anabel a@Ana", picked)).toBe("@Anabel a@Ana");
  });
});

describe("resolveMentions with spaces", () => {
  it("swaps a multi-word label and escapes it", () => {
    const picked = new Map([["Sebastian Montes", "<@U9>"]]);
    expect(resolveMentions("hey @Sebastian Montes, ok? @Sebastian alone", picked)).toBe(
      "hey <@U9>, ok? @Sebastian alone",
    );
  });
});

describe("activeMention", () => {
  it("finds the query at the caret", () => {
    expect(activeMention("Hey @seb")).toEqual({ start: 4, query: "seb" });
    expect(activeMention("@")).toEqual({ start: 0, query: "" });
  });
  it("lets the query hold spaces", () => {
    expect(activeMention("Hey @Sebastian Mon")?.query).toBe("Sebastian Mon");
    expect(activeMention("Hey @Sebastian ")?.query).toBe("Sebastian ");
  });
  it("is not a query right after picking", () => {
    const picked = ["Sebastian Montes"];
    expect(activeMention("Hey @Sebastian Montes ", picked)).toBeNull();
    expect(activeMention("Hey @Sebastian Montes", picked)).toBeNull();
    expect(activeMention("Hey @Sebastian Montes and", picked)).toBeNull();
    expect(activeMention("Hey @Sebastian Mon", picked)?.query).toBe("Sebastian Mon");
  });
  it("ignores emails, newlines, a second @ and long text", () => {
    expect(activeMention("email a@b.com")).toBeNull();
    expect(activeMention("Hey @seb\nmon")).toBeNull();
    expect(activeMention("Hey @seb @mon")?.query).toBe("mon");
    expect(activeMention("Hey @one two three four")).toBeNull();
    expect(activeMention("Hey @one two three")?.query).toBe("one two three");
    expect(activeMention(`@${"x".repeat(41)}`)).toBeNull();
  });
});
