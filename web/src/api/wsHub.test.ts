import { describe, expect, it, vi } from "vitest";
import type { ServerMsg } from "@/types";

describe("streamOf", () => {
  // The store listens for these on "nodes"; a type left unrouted is silently dropped by the real
  // websocket client (the mock hub emits straight to the stream, so only this catches it).
  it("routes every Slack push to the nodes stream", async () => {
    vi.stubGlobal("location", { search: "" });
    const { streamOf } = await import("./wsHub");
    for (const type of [
      "node.status",
      "slack.unread",
      "slack.notify",
      "slack.read",
      "slack.live",
      "slack.change",
    ]) {
      expect(streamOf({ type } as ServerMsg), type).toBe("nodes");
    }
  });
});
