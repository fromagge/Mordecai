import { useEffect, useState } from "react";
import { Layers, Pencil, Plus, X } from "lucide-react";
import { api } from "@/api/client";
import type { Link, Project } from "@/types";
import { isLive } from "@/lib/tree";
import { toast } from "@/components/ui/Dialogs";
import Markdown from "@/components/ui/Markdown";
import { WorkstreamEditor } from "./projectKnowledge";
import { useStore } from "@/store/storeContext";
import { newWorkstream } from "@/lib/actions/workstreamActions";
import { LinkIcon } from "./ProjectHeader";
import { Section } from "@/components/ui/layout";
import { WorkstreamAvatar } from "@/components/ui/avatars";

export function Workstreams({ project: projectItem }: { project: Project }) {
  const store = useStore();
  const [edit, setEdit] = useState(false);
  const wss = store.state.workstreams
    .filter((workstream) => workstream.project_id === projectItem.id)
    .sort((first, second) => first.sort - second.sort || first.name.localeCompare(second.name));
  const sessions = store.state.sessions.filter(
    (session) => session.project_id === projectItem.id && !session.archived,
  );
  const unsorted = sessions.filter(
    (session) =>
      !session.workstream_id || !wss.some((workstream) => workstream.id === session.workstream_id),
  ).length;
  return (
    <Section
      title="Workstreams"
      icon={Layers}
      bodyClass={edit ? "p-4 max-md:p-3" : "p-1.5"}
      actions={
        <>
          {wss.length > 0 && (
            <button
              className="btn btn-ghost btn-sm"
              aria-pressed={edit}
              onClick={() => setEdit(!edit)}
            >
              {edit ? "Done" : "Edit"}
            </button>
          )}
          <button className="btn btn-sm" onClick={() => newWorkstream(store, projectItem.id)}>
            <Plus size={12} />
            New workstream
          </button>
        </>
      }
    >
      {edit || !wss.length ? (
        <WorkstreamEditor project={projectItem} />
      ) : (
        <div>
          {wss.map((workstream) => {
            const mine = sessions.filter((session) => session.workstream_id === workstream.id);
            const live = mine.filter(isLive).length;
            return (
              <button
                key={workstream.id}
                className="list-row h-row-lg w-full text-left"
                onClick={() => store.openTab({ kind: "workstream", id: workstream.id })}
              >
                <WorkstreamAvatar pick={workstream} size="sm" />
                <span className="min-w-0 truncate text-ink">{workstream.name}</span>
                {workstream.description && (
                  <span className="min-w-0 flex-1 truncate text-xs text-ink-3 max-md:hidden">
                    {workstream.description}
                  </span>
                )}
                <span
                  className={
                    "ml-auto flex shrink-0 items-center gap-2 text-2xs tabular-nums " + "text-ink-3"
                  }
                >
                  {live > 0 && (
                    <span className="flex items-center gap-1 text-warn/90">
                      <span className="h-1.5 w-1.5 rounded-full bg-warn" />
                      {live}
                    </span>
                  )}
                  {mine.length} chat{mine.length === 1 ? "" : "s"}
                </span>
              </button>
            );
          })}
          {unsorted > 0 && (
            <div className="flex h-row items-center px-2 text-2xs text-ink-4">
              {unsorted} unsorted chat{unsorted === 1 ? "" : "s"}
            </div>
          )}
        </div>
      )}
    </Section>
  );
}
export function NotesEditor({
  projectId,
  onLoaded,
}: {
  projectId: string;
  onLoaded?: (md: string) => void;
}) {
  const [md, setMd] = useState<string | null>(null);
  const [saved, setSaved] = useState("");
  const [preview, setPreview] = useState(false);
  const [msg, setMsg] = useState("");
  useEffect(() => {
    setMd(null);
    api
      .getNotes(projectId)
      .then((text) => {
        setMd(text ?? "");
        setSaved(text ?? "");
        onLoaded?.(text ?? "");
      })
      .catch((value) => setMsg(String(value.message)));
  }, [projectId]);
  if (md === null) return <div className="text-sm text-ink-3">{msg || "Loading…"}</div>;
  const save = async () => {
    try {
      await api.putNotes(projectId, md);
      setSaved(md);
      setMsg("Saved");
      onLoaded?.(md);
    } catch (error: any) {
      setMsg(error.message);
    }
  };
  return (
    <div className="space-y-2">
      {preview ? (
        <div className="min-h-[7.5rem] rounded-lg border border-line bg-black/10 p-3">
          <Markdown text={md || "_Empty_"} />
        </div>
      ) : (
        <textarea
          className="input min-h-[12.5rem] font-mono text-xs leading-relaxed"
          value={md}
          aria-label="Project notes"
          placeholder="Conventions, commands, gotchas… injected into new chats"
          onChange={(event) => {
            setMd(event.target.value);
            setMsg("");
          }}
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
              event.preventDefault();
              if (md !== saved) save();
            }
          }}
        />
      )}
      <div className="flex items-center gap-2">
        <span className="text-xs text-ink-3">{msg}</span>
        <div className="flex-1" />
        <button className="btn btn-ghost btn-sm" onClick={() => setPreview(!preview)}>
          {preview ? "Edit" : "Preview"}
        </button>
        <button className="btn btn-primary btn-sm" disabled={md === saved} onClick={save}>
          Save
        </button>
      </div>
    </div>
  );
}
export function LinksEditor({ project: project }: { project: Project }) {
  const store = useStore();
  const links = project.links ?? [];
  const [edit, setEdit] = useState<Link[] | null>(null);
  const save = async () => {
    try {
      await api.updateProject(project.id, {
        links: (edit ?? [])
          .map((link) => ({ label: link.label.trim() || link.url, url: link.url.trim() }))
          .filter((data) => data.url),
      });
      await store.refresh();
      setEdit(null);
    } catch (error: any) {
      toast(`Could not save links: ${error?.message ?? error}`, "error");
    }
  };
  if (edit)
    return (
      <div className="space-y-2">
        {edit.map((link, i) => (
          <div key={i} className="flex gap-2 max-md:flex-col">
            <input
              className="input md:w-40"
              placeholder="Label"
              aria-label={`Link ${i + 1} label`}
              value={link.label}
              onChange={(event) =>
                setEdit(
                  edit.map((link, index) =>
                    index === i ? { ...link, label: event.target.value } : link,
                  ),
                )
              }
            />
            <div className="flex flex-1 gap-2">
              <input
                className="input flex-1"
                placeholder="https://…"
                aria-label={`Link ${i + 1} URL`}
                value={link.url}
                onChange={(event) =>
                  setEdit(
                    edit.map((link, index) =>
                      index === i ? { ...link, url: event.target.value } : link,
                    ),
                  )
                }
              />
              <button
                className="icon-btn h-[2.125rem] w-[2.125rem]"
                aria-label="Remove link"
                onClick={() => setEdit(edit.filter((_, index) => index !== i))}
              >
                <X size={13} />
              </button>
            </div>
          </div>
        ))}
        <div className="flex items-center gap-2">
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => setEdit([...edit, { label: "", url: "" }])}
          >
            <Plus size={12} />
            Add link
          </button>
          <div className="flex-1" />
          <button className="btn btn-ghost btn-sm" onClick={() => setEdit(null)}>
            Cancel
          </button>
          <button className="btn btn-primary btn-sm" onClick={save}>
            Save links
          </button>
        </div>
      </div>
    );
  return (
    <div className="flex flex-wrap items-center gap-2">
      {links.map((link) => (
        <a key={link.url} className="btn" href={link.url} target="_blank" rel="noreferrer">
          <LinkIcon url={link.url} />
          {link.label || link.url}
        </a>
      ))}
      {!links.length && <span className="text-sm text-ink-3">No links yet.</span>}
      <button
        className="btn btn-ghost btn-sm"
        onClick={() =>
          setEdit(links.length ? links.map((link) => ({ ...link })) : [{ label: "", url: "" }])
        }
      >
        <Pencil size={12} />
        Edit
      </button>
    </div>
  );
}
