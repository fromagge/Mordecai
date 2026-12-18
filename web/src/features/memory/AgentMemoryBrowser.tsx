import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ChevronRight,
  FileText,
  Folder,
  Loader2,
  Pencil,
  Search,
  X,
} from "lucide-react";
import { api } from "@/api/client";
import type { MemoryRoot, NodeInfo, Project } from "@/types";
import { decodeClaudeDir, deriveHome, isUnder, tildify } from "./memdirs";
import { useIsMobile } from "@/lib/media";
import { cn } from "@/lib/util";
import Markdown from "@/components/ui/Markdown";
import { toast } from "@/components/ui/Dialogs";
import { useStore } from "@/store/storeContext";
import { type MemGroup, type MemFile, listGroups, contentOf } from "./memoryGroups";
import { Empty, Segmented } from "@/components/ui/layout";

export default function AgentMemoryBrowser({
  project: projectItem,
  node,
}: {
  project: Project;
  node?: NodeInfo;
}) {
  const { state } = useStore();
  const online = !!node?.online;
  const mobile = useIsMobile();
  const [roots, setRoots] = useState<MemoryRoot[]>([]);
  const [agent, setAgent] = useState("");
  const [groups, setGroups] = useState<MemGroup[] | null>(null);
  const [open, setOpen] = useState<Record<string, boolean>>({});
  const [textItem, setQ] = useState("");
  const [file, setFile] = useState<MemFile | null>(null);
  const [orig, setOrig] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const contents = useRef(new Map<string, string>());
  const [, bump] = useState(0);

  useEffect(() => {
    setRoots([]);
    setAgent("");
    setFile(null);
    if (!online || !node) return;
    api
      .rpc(node.id, "agents.memory_roots")
      .then((value) => (Array.isArray(value) ? value : value?.roots) as MemoryRoot[] | undefined)
      .catch(() => undefined)
      .then((memoryRoots) => {
        const rs = (memoryRoots ?? []).filter((memoryRoot) => memoryRoot?.config_dir);
        const list = rs.length ? rs : [{ agent: "claude", config_dir: "~/.claude" }];
        setRoots(list);
        setAgent(
          (list.find((memoryRoot) => memoryRoot.agent === projectItem.default_agent) ?? list[0])
            .agent,
        );
      });
  }, [node?.id, online, projectItem.default_agent]);

  const root = roots.find((root) => root.agent === agent)?.config_dir;
  const nodeSessions = state.sessions.filter((session) => session.node_id === projectItem.node_id);
  const home = deriveHome([
    ...roots.map((root) => root.config_dir),
    projectItem.default_cwd,
    ...(projectItem.import_roots ?? []),
    ...nodeSessions.map((nodeSession) => nodeSession.cwd),
  ]);
  const known = [
    ...state.projects
      .filter((project) => project.node_id === projectItem.node_id)
      .flatMap((project) => [project.default_cwd, ...(project.import_roots ?? [])]),
    ...nodeSessions.map((nodeSession) => nodeSession.cwd),
  ];
  const mineRoots = [projectItem.default_cwd, ...(projectItem.import_roots ?? [])]
    .filter(Boolean)
    .map((text) => tildify(text.replace(/\/+$/, ""), home));
  const sig = `${home}|${known.join("|")}|${mineRoots.join("|")}`;

  useEffect(() => {
    setGroups(null);
    setFile(null);
    contents.current.clear();
    if (!root || !node) return;
    let stale = false;
    listGroups(
      node.id,
      root,
      (enc) => decodeClaudeDir(enc, { home, known }),
      (path) => isUnder(path, mineRoots),
    )
      .then((memGroups) => {
        if (!stale) {
          setGroups(memGroups);
          setOpen(
            Object.fromEntries(
              memGroups.filter((memGroup) => memGroup.mine).map((memGroup) => [memGroup.key, true]),
            ),
          );
        }
      })
      .catch((value) => {
        if (!stale) {
          setGroups([]);
          toast(`Agent memory: ${value?.message ?? value}`, "error");
        }
      });
    return () => {
      stale = true;
    };
  }, [node?.id, root, sig]);

  const term = textItem.trim().toLowerCase();
  useEffect(() => {
    if (term.length < 2 || !groups || !node) return;
    const missing = groups
      .flatMap((group) => group.files)
      .filter((memFile) => !contents.current.has(memFile.path))
      .slice(0, 200);
    if (!missing.length) return;
    let stale = false;
    Promise.all(
      missing.map((memFile) =>
        api
          .rpc(node.id, "fs.read", { path: memFile.path })
          .then((value) => contents.current.set(memFile.path, contentOf(value)))
          .catch(() => {}),
      ),
    ).then(() => {
      if (!stale) bump((count) => count + 1);
    });
    return () => {
      stale = true;
    };
  }, [term.length >= 2, groups]);

  const shown = useMemo(() => {
    if (!groups) return [];
    if (!term) return groups;
    return groups
      .map((group) => ({
        ...group,
        files: group.label.toLowerCase().includes(term)
          ? group.files
          : group.files.filter(
              (file) =>
                file.name.toLowerCase().includes(term) ||
                (contents.current.get(file.path) ?? "").toLowerCase().includes(term),
            ),
      }))
      .filter((data) => data.files.length);
  }, [groups, term, contents.current.size]);

  const dirty = editing && orig !== null && draft !== orig;
  const select = async (memFile: MemFile) => {
    if (dirty && !window.confirm("Discard unsaved changes?")) return;
    setFile(memFile);
    setEditing(false);
    setOrig(contents.current.get(memFile.path) ?? null);
    try {
      const contentOfItem = contentOf(await api.rpc(node!.id, "fs.read", { path: memFile.path }));
      contents.current.set(memFile.path, contentOfItem);
      setOrig(contentOfItem);
      setDraft(contentOfItem);
    } catch (error: any) {
      toast(`Could not read ${memFile.name}: ${error?.message ?? error}`, "error");
      setOrig("");
    }
  };
  const saveFile = async () => {
    if (!file || !node || !dirty) return;
    setSaving(true);
    try {
      await api.rpc(node.id, "fs.write", { path: file.path, content: draft });
      contents.current.set(file.path, draft);
      setOrig(draft);
      toast(`Saved ${file.name}`, "ok");
    } catch (error: any) {
      toast(`Save failed: ${error?.message ?? error}`, "error");
    } finally {
      setSaving(false);
    }
  };

  if (!node) return <div className="text-sm text-ink-3">No node assigned.</div>;
  if (!online) return <div className="text-sm text-ink-3">{node.hostname} is offline.</div>;
  const total = groups?.reduce((total, group) => total + group.files.length, 0) ?? 0;
  const groupLabel = (memGroup: MemGroup) =>
    memGroup.key ? memGroup.label : `${tildify(root ?? "", home)}`;

  const list = (
    <div className="flex min-h-0 flex-col gap-2">
      <div className="relative">
        <Search
          size={13}
          className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3"
        />
        <input
          className="input h-8 py-0 pl-8 pr-7 text-xs"
          value={textItem}
          onChange={(event) => setQ(event.target.value)}
          placeholder={`Search ${total || ""} memory files`.replace("  ", " ")}
          aria-label="Search agent memory"
        />
        {textItem && (
          <button
            className="icon-btn absolute right-1 top-1/2 h-6 w-6 -translate-y-1/2"
            aria-label="Clear search"
            onClick={() => setQ("")}
          >
            <X size={12} />
          </button>
        )}
      </div>
      <div className="min-h-0 overflow-y-auto md:max-h-[26rem]">
        {groups === null && (
          <div className="flex items-center gap-2 px-2 py-3 text-xs text-ink-3">
            <Loader2 size={12} className="animate-spin" />
            Reading {tildify(root ?? "", home)}…
          </div>
        )}
        {groups?.length === 0 && (
          <div className="px-2 py-3 text-xs text-ink-3">No memory files yet.</div>
        )}
        {groups && groups.length > 0 && !shown.length && (
          <div className="px-2 py-3 text-xs text-ink-3">No match for “{textItem}”.</div>
        )}
        {shown.map((memGroup, i) => {
          const isOpen = !!term || !!open[memGroup.key];
          const firstOther = !memGroup.mine && (i === 0 || shown[i - 1].mine);
          return (
            <div key={memGroup.key}>
              {firstOther && <div className="section-title px-2 pb-1 pt-3">Other folders</div>}
              <button
                className="list-row w-full text-left"
                aria-expanded={isOpen}
                title={memGroup.key || root}
                onClick={() => setOpen((record) => ({ ...record, [memGroup.key]: !isOpen }))}
              >
                <ChevronRight
                  size={12}
                  className={cn("shrink-0 text-ink-3 transition-transform", isOpen && "rotate-90")}
                />
                <Folder
                  size={13}
                  className={cn("shrink-0", memGroup.mine ? "text-accent/80" : "text-ink-3")}
                />
                <span
                  className={cn(
                    "min-w-0 flex-1 truncate font-mono text-xs",
                    memGroup.mine ? "text-ink" : "text-ink-2",
                  )}
                  dir="rtl"
                >
                  <bdi>{groupLabel(memGroup)}</bdi>
                </span>
                <span className="shrink-0 text-2xs tabular-nums text-ink-4">
                  {memGroup.files.length}
                </span>
              </button>
              {isOpen &&
                memGroup.files.map((fileItem) => (
                  <button
                    key={fileItem.path}
                    className="list-row w-full pl-8 text-left"
                    data-active={file?.path === fileItem.path}
                    onClick={() => select(fileItem)}
                  >
                    <FileText size={12} className="shrink-0 text-ink-3" />
                    <span className="min-w-0 truncate text-xs">
                      {fileItem.name.replace(/\.md$/, "")}
                    </span>
                  </button>
                ))}
            </div>
          );
        })}
      </div>
    </div>
  );

  const viewer = file ? (
    <div className="flex min-h-0 min-w-0 flex-col rounded-lg border border-line bg-black/10">
      <div className="flex min-h-[2.5rem] items-center gap-2 border-b border-white/[0.05] px-3">
        {mobile && (
          <button className="icon-btn" aria-label="Back to files" onClick={() => setFile(null)}>
            <ArrowLeft size={14} />
          </button>
        )}
        <div className="min-w-0 flex-1">
          <div className="truncate text-sm font-medium text-ink">
            {file.name}
            {dirty && (
              <span className="ml-1.5 text-warn" title="Unsaved changes">
                ●
              </span>
            )}
          </div>
          <div className="truncate font-mono text-3xs text-ink-3" title={file.path}>
            {tildify(file.path, home)}
          </div>
        </div>
        {editing ? (
          <>
            <button
              className="btn btn-ghost btn-sm"
              onClick={() => {
                setEditing(false);
                setDraft(orig ?? "");
              }}
            >
              Cancel
            </button>
            <button
              className="btn btn-primary btn-sm"
              disabled={!dirty || saving}
              onClick={saveFile}
              title="Save (Ctrl+S)"
            >
              {saving && <Loader2 size={12} className="animate-spin" />}Save
            </button>
          </>
        ) : (
          <button
            className="btn btn-sm"
            disabled={orig === null}
            onClick={() => {
              setDraft(orig ?? "");
              setEditing(true);
            }}
          >
            <Pencil size={12} />
            Edit
          </button>
        )}
      </div>
      {orig === null ? (
        <div className="flex items-center gap-2 p-4 text-xs text-ink-3">
          <Loader2 size={12} className="animate-spin" />
          Loading…
        </div>
      ) : editing ? (
        <textarea
          autoFocus
          aria-label={`Edit ${file.name}`}
          className={
            "min-h-[22rem] w-full flex-1 resize-y bg-transparent " +
            "p-3 font-mono text-xs leading-relaxed text-ink " +
            "outline-none"
          }
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === "s") {
              event.preventDefault();
              saveFile();
            }
          }}
        />
      ) : (
        <div className="overflow-y-auto p-4 md:max-h-[26rem]">
          {orig.trim() ? (
            <Markdown text={orig} />
          ) : (
            <span className="text-xs text-ink-3">Empty file.</span>
          )}
        </div>
      )}
    </div>
  ) : (
    <div
      className={
        "hidden items-center justify-center rounded-lg border " +
        "border-dashed border-line md:flex"
      }
    >
      <Empty icon={FileText} title="Pick a memory file">
        Files are grouped by the folder Claude was working in.
      </Empty>
    </div>
  );

  return (
    <div className="space-y-3 text-sm">
      {roots.length > 1 && (
        <div className="flex items-center gap-2">
          <Segmented
            label="Agent profile"
            value={agent}
            options={roots.map((root) => ({
              value: root.agent,
              label: root.agent,
              title: root.config_dir,
            }))}
            onChange={(text) => {
              if (!dirty || window.confirm("Discard unsaved changes?")) setAgent(text);
            }}
          />
          <span className="truncate font-mono text-2xs text-ink-4">
            {tildify(root ?? "", home)}
          </span>
        </div>
      )}
      {mobile ? (
        file ? (
          viewer
        ) : (
          list
        )
      ) : (
        <div className="grid grid-cols-[17rem_minmax(0,1fr)] gap-3">
          {list}
          {viewer}
        </div>
      )}
    </div>
  );
}
