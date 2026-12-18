import { describe, expect, it } from "vitest";
import { agentLabel } from "./agent";

describe("agentLabel", () => {
  it("shows the kind when a machine has one profile of it", () => {
    const agents = [
      { name: "claude-team", kind: "claude" as const },
      { name: "codex", kind: "codex" as const },
    ];
    expect(agentLabel("claude-team", agents)).toBe("Claude");
    expect(agentLabel("codex", agents)).toBe("Codex");
  });
  it("keeps the suffix when profiles of one kind need telling apart", () => {
    const agents = [
      { name: "claude", kind: "claude" as const },
      { name: "claude-aff", kind: "claude" as const },
    ];
    expect(agentLabel("claude", agents)).toBe("Claude");
    expect(agentLabel("claude-aff", agents)).toBe("Claude (Aff)");
  });
  it("capitalizes names without machine info", () => {
    expect(agentLabel("copilot")).toBe("Copilot");
    expect(agentLabel("claude-team")).toBe("Claude");
    expect(agentLabel("my-bot")).toBe("My Bot");
  });
});
