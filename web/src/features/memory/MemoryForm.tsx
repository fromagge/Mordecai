import { useState } from "react";
import { api } from "@/api/client";
import type { Memory } from "@/types";
import { scopePatch } from "./memory";
import { kindIcons, MarkdownEditor, reportMemoryError } from "./MemoryShared";
import { useStore } from "@/store/storeContext";

export function MemoryForm({
  projectId,
  memory: memory,
  initialScope,
  onDone,
}: {
  projectId: string;
  memory?: Memory;
  initialScope: string;
  onDone: () => void;
}) {
  const store = useStore();
  const [title, setTitle] = useState(memory?.title ?? ""),
    [body, setBody] = useState(memory?.body_md ?? ""),
    [kind, setKind] = useState<Memory["kind"]>(memory?.kind ?? "fact"),
    [scope, setScope] = useState(
      memory
        ? memory.scope === "project"
          ? "project"
          : memory.workstream_id || `chat:${memory.session_id}`
        : initialScope,
    ),
    [busy, setBusy] = useState(false);
  return (
    <form
      aria-label="Memory editor"
      className="card space-y-3 border-accent/30 p-4 max-md:p-3"
      onSubmit={async (event) => {
        event.preventDefault();
        setBusy(true);
        try {
          const patch = { title, body_md: body, kind, ...scopePatch(scope) };
          if (memory) await api.updateMemory(memory.id, patch);
          else await api.createMemory(projectId, patch);
          onDone();
        } catch (error) {
          reportMemoryError(error);
        } finally {
          setBusy(false);
        }
      }}
    >
      <label className="label">
        Title
        <input
          required
          maxLength={240}
          aria-label="Memory title"
          className="input mt-1"
          value={title}
          onChange={(event) => setTitle(event.target.value)}
        />
      </label>
      <div className="flex flex-wrap gap-3">
        <label className="label min-w-[10rem] flex-1">
          Kind
          <select
            aria-label="Memory kind"
            className="input mt-1"
            value={kind}
            onChange={(event) => setKind(event.target.value as Memory["kind"])}
          >
            {Object.keys(kindIcons).map((keyItem) => (
              <option key={keyItem}>{keyItem}</option>
            ))}
          </select>
        </label>
        <label className="label min-w-[10rem] flex-1">
          Scope
          <select
            aria-label="Memory scope"
            className="input mt-1"
            value={scope}
            onChange={(event) => setScope(event.target.value)}
          >
            <option value="project">Project</option>
            {store.state.workstreams
              .filter((workstream) => workstream.project_id === projectId)
              .map((workstream) => (
                <option key={workstream.id} value={workstream.id}>
                  {workstream.name}
                </option>
              ))}
            {store.state.sessions
              .filter((session) => session.project_id === projectId)
              .map((session) => (
                <option key={session.id} value={`chat:${session.id}`}>
                  Chat · {session.title}
                </option>
              ))}
          </select>
        </label>
      </div>
      <MarkdownEditor label="Memory body" value={body} onChange={setBody} />
      <div className="flex gap-2">
        <button disabled={busy || !title.trim() || !body.trim()} className="btn btn-primary">
          Save memory
        </button>
        <button type="button" className="btn" onClick={onDone}>
          Cancel
        </button>
      </div>
    </form>
  );
}
