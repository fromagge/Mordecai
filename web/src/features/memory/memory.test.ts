import { describe, expect, it } from "vitest";
import {
  budgetLabel,
  defaultRole,
  groupInjected,
  scopePatch,
  bodyIncludesTitle,
  latestMemoryJobs,
  memoryJobVisible,
  memoryUsage,
} from "./memory";
import type { Memory, Role, InjectedPreview, Job } from "@/types";
describe("injected memory", () => {
  it("groups only selected IDs in project/workstream/chat order", () => {
    const memories = [
      { id: "c", scope: "chat" },
      { id: "unused", scope: "project" },
      { id: "w", scope: "workstream" },
      { id: "p", scope: "project" },
    ] as Memory[];
    expect(
      groupInjected(memories, {
        memory_ids: ["c", "w", "p", "gone"],
      } as InjectedPreview).map((data) => [data.scope, data.items.map((item) => item.id)]),
    ).toEqual([
      ["project", ["p"]],
      ["workstream", ["w"]],
      ["chat", ["c"]],
    ]);
    expect(groupInjected(memories, { memory_ids: [] } as unknown as InjectedPreview)).toEqual([]);
  });
  it("shows exact byte budgets, including the separate total prompt limit", () => {
    expect(budgetLabel(9876)).toBe("9,876 / 10,000 bytes");
    expect(budgetLabel(16000, 16000)).toBe("16,000 / 16,000 bytes");
    expect(budgetLabel(0)).toBe("0 / 10,000 bytes");
  });
  it("uses enabled workstream defaults before project defaults", () => {
    const roles = [
      { id: "p", enabled: true, is_project_default: true, workstream_ids: [] },
      { id: "disabled", enabled: false, workstream_ids: ["w"] },
      { id: "w", enabled: true, workstream_ids: ["w"] },
    ] as unknown as Role[];
    expect(defaultRole(roles, "w")?.id).toBe("w");
    expect(defaultRole(roles, "other")?.id).toBe("p");
    expect(defaultRole([])).toBeUndefined();
  });
  it("clears the old child IDs when promoting or moving a memory", () => {
    expect(scopePatch("project")).toEqual({
      scope: "project",
      session_id: "",
      workstream_id: "",
    });
    expect(scopePatch("w")).toEqual({
      scope: "workstream",
      session_id: "",
      workstream_id: "w",
    });
    expect(scopePatch("chat:s")).toEqual({
      scope: "chat",
      session_id: "s",
      workstream_id: "",
    });
  });
});

describe("memory polish", () => {
  it("suppresses repeated titles despite whitespace and punctuation", () => {
    expect(
      bodyIncludesTitle({
        title: "Don't add attribution!",
        body_md: "Don't add attribution — use concise commits.",
      }),
    ).toBe(true);
    expect(bodyIncludesTitle({ title: "Deploy safely", body_md: "Use make deploy." })).toBe(false);
    expect(bodyIncludesTitle({ title: "", body_md: "Text" })).toBe(false);
  });
  it("keeps only the latest job per kind for this project", () => {
    const jobs = [
      { id: "old", project_id: "p", kind: "memory", created_at: "2026-01-01" },
      { id: "new", project_id: "p", kind: "memory", created_at: "2026-01-02" },
      { id: "import", project_id: "p", kind: "memory_import" },
      { id: "other", project_id: "other", kind: "memory" },
    ] as Job[];
    expect(latestMemoryJobs(jobs, "p").map((j) => j.id)).toEqual(["new", "import"]);
  });
  it("includes omitted IDs for the preview display", () => {
    const groups = groupInjected(
      [{ id: "omitted", scope: "chat" }] as Memory[],
      {
        memory_ids: [],
        scopes: [{ scope: "chat", omitted_ids: ["omitted"] }],
      } as unknown as InjectedPreview,
    );
    expect(groups[0].items[0].id).toBe("omitted");
  });
});

it("hides finished jobs after one minute but retains running and paused jobs", () => {
  const job = { status: "done", finished_at: "2026-01-01T00:00:00Z" } as Job;
  const start = Date.parse(job.finished_at!);
  expect(memoryJobVisible(job, start + 59999)).toBe(true);
  expect(memoryJobVisible(job, start + 60000)).toBe(false);
  expect(memoryJobVisible({ ...job, status: "running" }, start + 120000)).toBe(true);
  expect(memoryJobVisible({ ...job, status: "paused" }, start + 120000)).toBe(true);
});

describe("memoryUsage", () => {
  const now = Date.parse("2026-06-01T00:00:00Z"),
    ago = (days: number) => new Date(now - days * 86400e3).toISOString();
  it("shows count and recency", () => {
    expect(memoryUsage({ use_count: 4, last_used_at: ago(3), created_at: ago(90) }, now)).toEqual({
      label: "Used 4× · 3d ago",
      stale: false,
    });
  });
  it("flags never-used memories older than 60 days", () => {
    expect(memoryUsage({ use_count: 0, last_used_at: "", created_at: ago(61) }, now)).toEqual({
      label: "Never used",
      stale: true,
    });
    expect(memoryUsage({ created_at: ago(10) }, now).stale).toBe(false);
  });
  it("goes stale from the last use, not creation", () => {
    expect(
      memoryUsage({ use_count: 2, last_used_at: ago(70), created_at: ago(80) }, now).stale,
    ).toBe(true);
  });
});
