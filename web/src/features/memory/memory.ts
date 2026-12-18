import type { Memory, Role, InjectedPreview, Job } from "@/types";
export function defaultRole(roles: Role[], workstreamId?: string) {
  const enabled = roles.filter((role) => role.enabled);
  return (
    enabled.find((role) => !!workstreamId && role.workstream_ids.includes(workstreamId)) ??
    enabled.find((role) => role.is_project_default)
  );
}
export function groupInjected(memories: Memory[], preview: InjectedPreview) {
  const selected = new Set([
    ...preview.memory_ids,
    ...(preview.scopes ?? []).flatMap((injectionScope) => injectionScope.omitted_ids),
  ]);
  return (["project", "workstream", "chat"] as const)
    .map((scope) => ({
      scope,
      items: memories.filter((memory) => memory.scope === scope && selected.has(memory.id)),
    }))
    .filter((data) => data.items.length);
}
export function budgetLabel(bytes: number, limit = 10000) {
  return `${bytes.toLocaleString("en-US")} / ${limit.toLocaleString("en-US")} bytes`;
}
export function scopePatch(value: string) {
  if (value.startsWith("chat:"))
    return {
      scope: "chat" as const,
      session_id: value.slice(5),
      workstream_id: "",
    };
  return value === "project"
    ? { scope: "project" as const, workstream_id: "", session_id: "" }
    : { scope: "workstream" as const, workstream_id: value, session_id: "" };
}

export function bodyIncludesTitle(pick: Pick<Memory, "title" | "body_md">) {
  const normalize = (text: string) => text.toLocaleLowerCase().replace(/[^\p{L}\p{N}]/gu, "");
  const title = normalize(pick.title);
  return !!title && normalize(pick.body_md).startsWith(title);
}
export function latestMemoryJobs(jobs: Job[], project: string) {
  const seen = new Set<string>();
  return [...jobs]
    .sort((first, second) => (second.created_at ?? "").localeCompare(first.created_at ?? ""))
    .filter((j) => {
      if (
        j.project_id !== project ||
        !["memory", "memory_import"].includes(j.kind) ||
        seen.has(j.kind)
      ) {
        return false;
      }
      seen.add(j.kind);
      return true;
    });
}
export function memoryJobVisible(job: Job, now: number, observedFinished = now) {
  return (
    !["done", "error"].includes(job.status) ||
    now - (job.finished_at ? Date.parse(job.finished_at) : observedFinished) < 60000
  );
}

const STALE_DAYS = 60;
/** "Used 4× · 3d ago" or "Never used", plus whether it has gone stale (60+ days untouched). */
export function memoryUsage(
  memory: Pick<Memory, "use_count" | "last_used_at" | "created_at">,
  now = Date.now(),
) {
  const count = memory.use_count ?? 0,
    used = count > 0 && !!memory.last_used_at;
  const days = Math.max(
    0,
    Math.floor((now - Date.parse(used ? memory.last_used_at! : memory.created_at)) / 86400e3),
  );
  const when = days < 1 ? "today" : `${days}d ago`;
  return {
    label: used ? `Used ${count}× · ${when}` : "Never used",
    stale: Number.isFinite(days) && days >= STALE_DAYS,
  };
}
