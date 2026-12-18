import { beforeAll, describe, expect, it, vi } from "vitest";

describe("messageImage", () => {
  let img: (url?: string) => string | undefined;
  beforeAll(async () => {
    vi.stubGlobal("location", { search: "" });
    img = (await import("./SlackFiles")).messageImage("n1");
  });
  it("sends Slack-hosted files through the hub, whichever files host Slack named", () => {
    for (const url of [
      "https://files.slack.com/files-pri/T1-F1/a.png",
      "https://files-origin.slack.com/files-pri/T1-F1/a.png",
    ]) {
      const out = img(url)!;
      expect(out.startsWith("/api/nodes/n1/slack-file?url=") || out.startsWith("data:")).toBe(true);
      if (!out.startsWith("data:"))
        expect(decodeURIComponent(out.split("url=")[1])).toBe(
          "https://files.slack.com/files-pri/T1-F1/a.png",
        );
    }
  });
  it("loads other hosts over https", () => {
    expect(img("http://cdn.example.com/x.png")).toBe("https://cdn.example.com/x.png");
    expect(img(undefined)).toBeUndefined();
  });
});
