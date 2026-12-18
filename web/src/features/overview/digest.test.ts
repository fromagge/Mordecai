import { describe, expect, it } from "vitest";
import { summarizeDigest } from "./digest";

describe("summarizeDigest", () => {
  it("is empty for empty input", () => {
    expect(summarizeDigest("")).toEqual({ summary: "", truncated: false });
    expect(summarizeDigest(undefined)).toEqual({ summary: "", truncated: false });
    expect(summarizeDigest("  \n\n ")).toEqual({ summary: "", truncated: false });
  });

  it("takes the first section's paragraph and skips the leading heading", () => {
    const md =
      "## What it is\nTracks lab samples from intake to disposal.\n\n" +
      "## Current state\n- MP-724 in progress\n";
    expect(summarizeDigest(md)).toEqual({
      summary: "Tracks lab samples from intake to disposal.",
      truncated: true,
    });
  });

  it("stops at the first blank line", () => {
    const md =
      "## MP-724 · Retention\n\nNightly job archives samples.\n\n" +
      "- Migration merged\n- Behind a flag";
    expect(summarizeDigest(md)).toEqual({
      summary: "Nightly job archives samples.",
      truncated: true,
    });
  });

  it("caps the lead at maxLines lines", () => {
    const md = "# T\n- a\n- b\n- c\n- d\n- e\n- f";
    expect(summarizeDigest(md)).toEqual({ summary: "- a\n- b\n- c\n- d", truncated: true });
    expect(summarizeDigest(md, 2).summary).toBe("- a\n- b");
  });

  it("does not report truncation when the whole digest fits", () => {
    expect(summarizeDigest("Just one line.")).toEqual({
      summary: "Just one line.",
      truncated: false,
    });
    expect(summarizeDigest("## Title\n\nOne paragraph\nover two lines.")).toEqual({
      summary: "One paragraph\nover two lines.",
      truncated: true,
    });
    expect(summarizeDigest("line one\nline two\n")).toEqual({
      summary: "line one\nline two",
      truncated: false,
    });
  });

  it("separates a paragraph from a following list without a blank line", () => {
    expect(summarizeDigest("Intro text.\n- item 1\n- item 2").summary).toBe("Intro text.");
  });

  it("clips a single very long paragraph at a word boundary", () => {
    const long = Array.from({ length: 120 }, (_, i) => `word${i}`).join(" ");
    const summarizeDigestItem = summarizeDigest(long);
    expect(summarizeDigestItem.truncated).toBe(true);
    expect(summarizeDigestItem.summary.endsWith("…")).toBe(true);
    expect(summarizeDigestItem.summary.length).toBeLessThanOrEqual(421);
    expect(summarizeDigestItem.summary).toMatch(/^word0 word1 .* word\d+…$/);
  });

  it("falls back to the heading when the digest has only headings", () => {
    expect(summarizeDigest("## Only a title")).toEqual({
      summary: "Only a title",
      truncated: false,
    });
    expect(summarizeDigest("# A\n## B")).toEqual({ summary: "A", truncated: true });
  });

  it("keeps code fences balanced when cutting", () => {
    const md = "```\nline1\nline2\nline3\nline4\n```";
    const summarizeDigestItem = summarizeDigest(md, 3);
    expect(summarizeDigestItem.summary.match(/```/g)?.length ?? 0).toBe(0);
    expect(summarizeDigestItem.truncated).toBe(true);
  });

  it("normalizes CRLF", () => {
    expect(summarizeDigest("## H\r\nBody line.\r\n\r\nMore.").summary).toBe("Body line.");
  });
});
