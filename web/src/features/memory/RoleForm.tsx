import { useState } from "react";
import { api } from "@/api/client";
import type { Role } from "@/types";
import { cn } from "@/lib/util";
import { MarkdownEditor, reportMemoryError } from "./MemoryShared";
import { useStore } from "@/store/storeContext";

export function RoleForm({
  projectId,
  role,
  onDone,
}: {
  projectId: string;
  role?: Role;
  onDone: () => void;
}) {
  const store = useStore();
  const [partial, setR] = useState<Partial<Role>>(
      role ?? {
        name: "",
        description: "",
        instructions_md: "",
        workstream_ids: [],
        is_project_default: false,
        enabled: true,
      },
    ),
    [busy, setBusy] = useState(false);
  return (
    <form
      aria-label="Role editor"
      className="card space-y-3 border-accent/30 p-4 max-md:p-3"
      onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        try {
          const {
            name,
            description,
            instructions_md,
            workstream_ids,
            is_project_default,
            enabled,
          } = partial;
          const patch = {
            name,
            description,
            instructions_md,
            workstream_ids,
            is_project_default,
            enabled,
          };
          if (role) await api.updateRole(role.id, patch);
          else await api.createRole(projectId, patch);
          onDone();
        } catch (error) {
          reportMemoryError(error);
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="label">
        Name
        <input
          aria-label="Role name"
          className="input mt-1"
          required
          maxLength={120}
          value={partial.name}
          onChange={(event) => setR({ ...partial, name: event.target.value })}
        />
      </label>
      <label className="label">
        Description
        <input
          aria-label="Role description"
          className="input mt-1"
          maxLength={4000}
          value={partial.description}
          onChange={(event) => setR({ ...partial, description: event.target.value })}
        />
      </label>
      <MarkdownEditor
        label="Role instructions"
        value={partial.instructions_md ?? ""}
        onChange={(text) => setR({ ...partial, instructions_md: text })}
      />
      <label className="flex items-center gap-2 text-xs">
        <input
          type="checkbox"
          checked={partial.is_project_default}
          onChange={(event) => setR({ ...partial, is_project_default: event.target.checked })}
        />
        Project default
      </label>
      <div className="label">Default for workstreams</div>
      <div className="flex flex-wrap gap-2">
        {store.state.workstreams
          .filter((workstream) => workstream.project_id === projectId)
          .map((workstream) => (
            <button
              type="button"
              key={workstream.id}
              aria-pressed={partial.workstream_ids?.includes(workstream.id)}
              className={cn(
                "chip border px-2 py-1",
                partial.workstream_ids?.includes(workstream.id)
                  ? "border-accent/50 bg-accent/10 text-accent-hover"
                  : "border-line text-ink-3",
              )}
              onClick={() =>
                setR({
                  ...partial,
                  workstream_ids: partial.workstream_ids?.includes(workstream.id)
                    ? partial.workstream_ids.filter((id) => id !== workstream.id)
                    : [...(partial.workstream_ids ?? []), workstream.id],
                })
              }
            >
              {workstream.name}
            </button>
          ))}
      </div>
      <div className="flex gap-2">
        <button
          className="btn btn-primary"
          disabled={busy || !partial.name?.trim() || !partial.instructions_md?.trim()}
        >
          Save role
        </button>
        <button type="button" className="btn" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}
