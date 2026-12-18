import { describe, expect, it } from "vitest";
import type { GPUJob, GPUState } from "@/types";
import { notStarted, ordinal, pendingLabel, queuePosition } from "./pending";

const job = (session_id: string | undefined, position: number): GPUJob => ({
  kind: "transcribe",
  model: "whisper",
  priority: 0,
  session_id,
  position,
  queued_at: "2026-01-01T00:00:00Z",
});
const gpu = (queue: GPUJob[]): GPUState => ({
  enabled: true,
  loaded: "whisper",
  state: "busy",
  queue,
});

describe("ordinal", () => {
  it("spells places", () => {
    expect(ordinal(2)).toBe("2nd");
    expect(ordinal(3)).toBe("3rd");
    expect(ordinal(4)).toBe("4th");
    expect(ordinal(11)).toBe("11th");
    expect(ordinal(22)).toBe("22nd");
  });
});

describe("pendingLabel", () => {
  const state = gpu([job(undefined, 1), job("a", 2), job("b", 1)]);
  it("shows the place from the second on", () => {
    expect(pendingLabel({ id: "a", status: "transcribing" }, state)).toBe(
      "Transcribing… (2nd in queue)",
    );
    expect(pendingLabel({ id: "b", status: "transcribing" }, state)).toBe("Transcribing…");
    expect(pendingLabel({ id: "a", status: "routing" }, state)).toBe("Routing… (2nd in queue)");
  });
  it("is plain when running or when the GPU is not scheduled", () => {
    expect(pendingLabel({ id: "x", status: "routing" }, state)).toBe("Routing…");
    expect(pendingLabel({ id: "x", status: "transcribing" }, undefined)).toBe("Transcribing…");
  });
  it("shows the error of a failed chat, capitalized", () => {
    const failed = {
      id: "f",
      status: "failed" as const,
      pending: { kind: "transcribe" as const, error: "no speech was heard" },
    };
    expect(pendingLabel(failed, state)).toBe("No speech was heard");
    expect(notStarted(failed)).toBe(true);
  });
  it("is empty for a running chat", () => {
    expect(pendingLabel({ id: "r", status: "running" }, state)).toBe("");
    expect(notStarted({ status: "running" })).toBe(false);
    expect(queuePosition(state, "a")).toBe(2);
  });
});
