import { describe, expect, it } from "vitest";
import { emojiChar } from "./emoji";
import { richPlain } from "./RichText";

describe("Slack rich content", () => {
  it("shows the words of a rich-text JSON title instead of the JSON", () => {
    expect(
      richPlain(
        '[{"type":"rich_text","block_id":"GfDb","elements":' +
          '[{"type":"rich_text_section","elements":' +
          '[{"type":"text","text":"PROJ-23085"}]}]}]',
      ),
    ).toBe("PROJ-23085");
    expect(richPlain("Plain title")).toBe("Plain title");
    expect(
      richPlain(
        '[{"type":"rich_text","elements":[{"type":"rich_text_section","elements":' +
          '[{"type":"user","user_id":"U1","user_name":"Ana"},' +
          '{"type":"text","text":" shipped "},' +
          '{"type":"emoji","name":"rocket"}]}]}]',
      ),
    ).toBe("@Ana shipped 🚀");
  });
  it("knows the full standard emoji set, not just a handful", () => {
    expect(emojiChar("tada")).toBe("🎉");
    expect(emojiChar("white_check_mark")).toBe("✅");
    expect(emojiChar("face_with_monocle")).toBe("🧐");
    expect(emojiChar("not_a_real_emoji")).toBe(":not_a_real_emoji:");
  });
});
