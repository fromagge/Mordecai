import { describe, expect, it } from "vitest";
import { childChip } from "./childState";

describe("childChip", () => {
  it("is working while a turn runs", () => {
    expect(childChip({ status: "running" })).toBe("working");
    expect(childChip({ status: "starting", outcome: "in_progress" })).toBe("working");
  });
  it("waits on you between turns, or when blocked or asking", () => {
    expect(childChip({ status: "idle" })).toBe("waiting");
    expect(childChip({ status: "idle", outcome: "in_progress" })).toBe("waiting");
    expect(childChip({ status: "idle", outcome: "question" })).toBe("waiting");
    expect(childChip({ status: "sleeping", outcome: "blocked" })).toBe("waiting");
  });
  it("is done when the analysis says so, even after deletion", () => {
    expect(childChip({ status: "idle", outcome: "done" })).toBe("done");
    expect(childChip({ status: "deleted", outcome: "done", deleted: true })).toBe("done");
  });
  it("is stopped when abandoned, exited or deleted unfinished", () => {
    expect(childChip({ status: "idle", outcome: "abandoned" })).toBe("stopped");
    expect(childChip({ status: "exited" })).toBe("stopped");
    expect(childChip({ status: "deleted", deleted: true })).toBe("stopped");
  });
});
