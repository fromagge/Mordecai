import { useCallback, useEffect, useId, useRef, useState } from "react";
import { Scale, Heart, TriangleAlert, List, Settings, Link, Info, User } from "lucide-react";
import { api } from "@/api/client";
import type { Memory, Role } from "@/types";
import { defaultRole } from "./memory";
import Markdown from "@/components/ui/Markdown";
import { toast } from "@/components/ui/Dialogs";
import { getHub } from "@/api/wsHub";

export const kindIcons = {
  rule: Scale,
  preference: Heart,
  gotcha: TriangleAlert,
  procedure: List,
  environment: Settings,
  reference: Link,
  fact: Info,
  person: User,
};
// Wait this long after the last memory/roles push before refetching, so a burst of saves (a
// memory job writes many) reloads once instead of once per save.
export const MEMORY_RELOAD_DEBOUNCE_MS = 1000;
// One request per project at a time: every chat's memory panel mounts useMemory, sometimes more
// than once, and they all reload on the same push.
const inflight = new Map<string, Promise<[Memory[], Role[]]>>();
function fetchMemory(projectId: string) {
  let request = inflight.get(projectId);
  if (!request) {
    request = Promise.all([api.memories(projectId), api.roles(projectId)]).finally(() =>
      inflight.delete(projectId),
    );
    inflight.set(projectId, request);
  }
  return request;
}
export function useMemory(projectId: string) {
  const [memories, setMemories] = useState<Memory[]>([]),
    [roles, setRoles] = useState<Role[]>([]),
    [error, setError] = useState(""),
    [refreshedAt, setRefreshedAt] = useState<Date>();
  const request = useRef(0);
  const reload = useCallback(async () => {
    if (!projectId) return;
    const serial = ++request.current;
    try {
      const [memoriesItem, rolesItem] = await fetchMemory(projectId);
      if (serial !== request.current) return;
      setMemories(memoriesItem ?? []);
      setRoles(rolesItem ?? []);
      setError("");
      setRefreshedAt(new Date());
    } catch (error) {
      if (serial === request.current)
        setError(error instanceof Error ? error.message : String(error));
    }
  }, [projectId]);
  useEffect(() => {
    if (!projectId) return;
    let alive = true;
    const load = () => {
      if (alive) void reload();
    };
    let timer: ReturnType<typeof setTimeout> | undefined;
    load();
    const unsub = getHub().subscribe("sessions", (serverMsg) => {
      if (
        (serverMsg.type === "memory.updated" || serverMsg.type === "roles.updated") &&
        serverMsg.project_id === projectId
      ) {
        clearTimeout(timer);
        timer = setTimeout(load, MEMORY_RELOAD_DEBOUNCE_MS);
      }
    });
    return () => {
      alive = false;
      clearTimeout(timer);
      request.current++;
      unsub();
    };
  }, [projectId, reload]);
  return { memories, roles, error, reload, refreshedAt };
}
export function MarkdownEditor({
  value,
  onChange,
  label,
}: {
  value: string;
  onChange: (text: string) => void;
  label: string;
}) {
  const [preview, setPreview] = useState(false);
  return (
    <div className="space-y-2">
      <div className="flex gap-2">
        <span className="label flex-1">{label}</span>
        <button
          type="button"
          className="text-xs text-accent-hover"
          onClick={() => setPreview(!preview)}
        >
          {preview ? "Write" : "Preview"}
        </button>
      </div>
      {preview ? (
        <div className="min-h-24 rounded border border-white/10 p-3">
          <Markdown text={value} />
        </div>
      ) : (
        <textarea
          aria-label={label}
          className="input min-h-32 font-mono text-xs"
          value={value}
          onChange={(event) => onChange(event.target.value)}
        />
      )}
    </div>
  );
}
export function RoleSelect({
  roles,
  value,
  workstreamId,
  onChange,
}: {
  roles: Role[];
  value: string;
  workstreamId?: string;
  onChange: (text: string) => void;
}) {
  const pickerId = useId();
  const resolved = roles.find((role) => role.id === value) ?? defaultRole(roles, workstreamId);
  return (
    <div>
      <label className="label" htmlFor={pickerId}>
        Role
      </label>
      <select
        id={pickerId}
        aria-label="Role"
        className="input"
        value={value}
        onChange={(event) => onChange(event.target.value)}
      >
        <option value="">
          Automatic
          {defaultRole(roles, workstreamId)
            ? ` · ${defaultRole(roles, workstreamId)!.name}`
            : " · no default"}
        </option>
        {roles
          .filter((role) => role.enabled)
          .map((role) => (
            <option key={role.id} value={role.id}>
              {role.name}
            </option>
          ))}
      </select>
      {resolved?.description && <p className="mt-1 text-xs text-ink-3">{resolved.description}</p>}
    </div>
  );
}
export function reportMemoryError(data: unknown) {
  toast(data instanceof Error ? data.message : String(data), "error");
}
