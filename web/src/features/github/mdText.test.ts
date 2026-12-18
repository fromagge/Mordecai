import { describe, expect, it } from "vitest";
import { ghEmoji, hardBreaks } from "./mdText";

describe("hardBreaks", () => {
  it("keeps paragraph newlines as breaks but leaves lists, headings and code alone", () => {
    expect(hardBreaks("**As a** user,\nI want x\n\n## Head\n- a\n- b\n```\nx\ny\n```")).toBe(
      "**As a** user,  \nI want x\n\n## Head\n- a\n- b\n```\nx\ny\n```",
    );
  });
});

describe("ghEmoji", () => {
  it("replaces known shortcodes outside code only", () => {
    expect(ghEmoji("Up to standards :white_check_mark: `:x:` :unknown:")).toBe(
      "Up to standards ✅ `:x:` :unknown:",
    );
  });
});
