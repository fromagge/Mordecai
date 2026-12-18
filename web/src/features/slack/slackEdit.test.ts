import { describe, expect, it } from "vitest";
import { fromEditable, toEditable } from "./slackEdit";

describe("Slack edit round trip", () => {
  const raw =
    "Hey <@U1|Ana Maria> and <@U2>, see <https://x.example/a?b=1&amp;c=2|the doc> in " +
    "<#C9|dev> :tada: *bold* _it_ ~gone~ `a &lt; b` &amp; <!here> <https://plain.example>";

  it("shows what people read", () => {
    const toEditableItem = toEditable(raw, { U2: "Bo" });
    expect(toEditableItem.text).toBe(
      "Hey @Ana Maria and @Bo, see [the doc](https://x.example/a?b=1&c=2) in #dev :tada: " +
        "*bold* _it_ ~gone~ `a < b` & @here https://plain.example",
    );
  });

  it("saves exactly what Slack stored when nothing changed", () => {
    const toEditableItem = toEditable(raw, { U2: "Bo" });
    expect(fromEditable(toEditableItem.text, toEditableItem.tokens)).toBe(
      raw
        .replace("<https://plain.example>", "https://plain.example")
        .replace("<@U1|Ana Maria>", "<@U1>"),
    );
  });

  it("keeps mentions, links and formatting through an edit", () => {
    const toEditableItem = toEditable(raw, { U2: "Bo" });
    const edited = toEditableItem.text.replace("see", "check").replace(":tada:", ":tada: :rocket:");
    const out = fromEditable(edited, toEditableItem.tokens);
    expect(out).toContain(
      "<@U1> and <@U2>, check <https://x.example/a?b=1&amp;c=2|the doc> in <#C9|dev> :tada: " +
        ":rocket: *bold*",
    );
    expect(out).toContain("`a &lt; b` &amp; <!here>");
  });

  it("does not turn similar words into mentions", () => {
    const toEditableItem = toEditable("<@U1|Ana> hi", {});
    expect(fromEditable("@Ana and @Anabel, email ana@x.com", toEditableItem.tokens)).toBe(
      "<@U1> and @Anabel, email ana@x.com",
    );
  });
});
