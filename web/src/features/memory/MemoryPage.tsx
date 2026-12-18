import { MemoryJob } from "./MemoryJob";
import { useCallback, useEffect, useState, type ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { Brain, Plus, Pencil, Trash2, Download, Sparkles, Shield } from "lucide-react";
import { api } from "@/api/client";
import type { Job, Memory, Role, RoleProposal } from "@/types";
import { latestMemoryJobs } from "./memory";
import { cn } from "@/lib/util";
import Markdown from "@/components/ui/Markdown";
import { confirmDialog } from "@/components/ui/Dialogs";
import AgentMemoryBrowser from "./AgentMemoryBrowser";
import { kindIcons, reportMemoryError, useMemory } from "./MemoryShared";
import { sources } from "./memoryParts";
import { MemoryForm } from "./MemoryForm";
import { MemoryCard } from "./MemoryCard";
import { RoleForm } from "./RoleForm";
import { RoleRefresh } from "./RoleRefresh";
import { useStore } from "@/store/storeContext";
import { Disclosure } from "@/components/ui/layout";
import { getHub } from "@/api/wsHub";

export default function MemoryPage({
  projectId,
  workstreamId,
  embedded = false,
  notes,
}: {
  projectId: string;
  workstreamId?: string;
  embedded?: boolean;
  notes?: ReactNode;
}) {
  const store = useStore(),
    projectItem = store.project(projectId);
  const location = useLocation();
  const { memories, roles, error, reload, refreshedAt } = useMemory(projectId);
  const [tab, setTab] = useState("memory"),
    [scope, setScope] = useState(location.hash ? "all" : (workstreamId ?? "project")),
    [kind, setKind] = useState(""),
    [source, setSource] = useState(""),
    [textItem, setQ] = useState(""),
    [disabled, setDisabled] = useState(false),
    [matches, setMatches] = useState<Memory[] | null>(null),
    [searchError, setSearchError] = useState(""),
    [edit, setEdit] = useState<Memory | "new" | null>(null),
    [roleEdit, setRoleEdit] = useState<Role | "new" | null>(null),
    [proposals, setProposals] = useState<RoleProposal[]>([]),
    [reviewing, setReviewing] = useState(true),
    [jobs, setJobs] = useState<Job[]>([]),
    [busy, setBusy] = useState(false);
  useEffect(() => {
    api.jobs().then(setJobs).catch(reportMemoryError);
    return getHub().subscribe("sessions", (serverMsg) => {
      if (serverMsg.type === "job.updated")
        setJobs((js) => [serverMsg.job, ...js.filter((j) => j.id !== serverMsg.job.id)]);
    });
  }, []);
  const loadProposals = useCallback(
    () => api.roleProposals(projectId).then(setProposals).catch(reportMemoryError),
    [projectId],
  );
  useEffect(() => {
    void loadProposals();
    return getHub().subscribe("sessions", (serverMsg) => {
      if (serverMsg.type === "roles.updated" && serverMsg.project_id === projectId)
        void loadProposals();
    });
  }, [projectId, loadProposals]);
  useEffect(() => {
    let stale = false;
    setSearchError("");
    if (!textItem.trim()) {
      setMatches(null);
      return;
    }
    const setTimeoutItem = setTimeout(
      () =>
        api
          .memories(projectId, { text: textItem })
          .then((ms) => {
            if (!stale) setMatches(ms);
          })
          .catch((value) => {
            if (!stale) setSearchError(value.message);
          }),
      250,
    );
    return () => {
      stale = true;
      clearTimeout(setTimeoutItem);
    };
  }, [projectId, textItem, memories]);
  useEffect(() => {
    if (!location.hash.startsWith("#memory-")) return;
    setScope("all");
    const frame = requestAnimationFrame(() =>
      document.getElementById(location.hash.slice(1))?.scrollIntoView({ block: "center" }),
    );
    return () => cancelAnimationFrame(frame);
  }, [location.hash, memories]);
  const done = () => {
    setEdit(null);
    setRoleEdit(null);
    void reload();
  };
  const rows = (matches ?? memories)
    .filter(
      (memory) =>
        (disabled || memory.enabled) &&
        (!kind || memory.kind === kind) &&
        (!source || memory.source === source) &&
        (scope === "all" ||
          (scope === "project" && memory.scope === "project") ||
          (scope === "chats" && memory.scope === "chat") ||
          (memory.scope === "workstream" && memory.workstream_id === scope)),
    )
    .sort(
      (first, second) =>
        Number(second.pinned) - Number(first.pinned) ||
        second.updated_at.localeCompare(first.updated_at),
    );
  const start = async (action: "import" | "generate") => {
    setBusy(true);
    try {
      const j = await (action === "import"
        ? api.importMemory(projectId)
        : api.generateMemory(projectId));
      setJobs((js) => [j, ...js.filter((job) => job.id !== j.id)]);
    } catch (error) {
      reportMemoryError(error);
    } finally {
      setBusy(false);
    }
  };
  const activeJobs = latestMemoryJobs(jobs, projectId);
  const jobBusy = (kind: Job["kind"]) =>
    busy ||
    activeJobs.some((j) => j.kind === kind && (j.status === "running" || j.status === "paused"));
  const jobButtons = (
    <div className="flex flex-wrap items-center gap-1.5">
      <button className="btn" disabled={jobBusy("memory_import")} onClick={() => start("import")}>
        <Download size={13} />
        Import CLI memory
      </button>
      <button className="btn" disabled={jobBusy("memory")} onClick={() => start("generate")}>
        <Sparkles size={13} />
        Generate from chats
      </button>
    </div>
  );
  const body = (
    <>
      <header className="card space-y-4 p-4 max-md:p-3">
        <div className="flex flex-wrap items-start gap-3">
          <span
            className={
              "flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-accent/10 " +
              "text-accent"
            }
          >
            <Brain size={18} />
          </span>
          <div className="min-w-0 flex-1 basis-48">
            <h2 className="text-base font-medium text-ink">Memory & roles</h2>
            <p className="mt-1 text-xs leading-relaxed text-ink-3">
              Durable knowledge and operating instructions, included when a chat starts or resumes.
            </p>
          </div>
          {jobButtons}
        </div>
        <dl className="grid grid-cols-2 gap-3 border-t border-line pt-3 text-xs sm:grid-cols-4">
          <div>
            <dt className="text-ink-3">Memories</dt>
            <dd className="mt-1 text-ink">
              {memories.filter((memory) => memory.enabled).length} enabled{" "}
              <span className="text-ink-4">/ {memories.length}</span>
            </dd>
          </div>
          <div>
            <dt className="text-ink-3">Roles</dt>
            <dd className="mt-1 text-ink">
              {roles.filter((role) => role.enabled).length} enabled{" "}
              <span className="text-ink-4">/ {roles.length}</span>
            </dd>
          </div>
          <div>
            <dt className="text-ink-3">Context budget</dt>
            <dd
              className="mt-1 text-ink"
              title={
                "Role up to 2 KB; remaining space is shared by project, workstream and " +
                "chat memories."
              }
            >
              10 KB per chat
            </dd>
          </div>
          <div>
            <dt className="text-ink-3">Last refreshed</dt>
            <dd className="mt-1 text-ink">
              {refreshedAt ? (
                <time dateTime={refreshedAt.toISOString()} title={refreshedAt.toLocaleString()}>
                  {refreshedAt.toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                </time>
              ) : (
                "Loading…"
              )}
            </dd>
          </div>
        </dl>
      </header>
      {activeJobs.map((j) => (
        <MemoryJob key={j.id} job={j} />
      ))}
      {(error || searchError) && (
        <p role="alert" className="text-sm text-err">
          {error || searchError}
        </p>
      )}
      <nav aria-label="Memory sections" className="flex gap-1 overflow-x-auto border-b border-line">
        {["memory", "roles", ...(notes ? ["notes"] : [])].map((text) => (
          <button
            key={text}
            aria-pressed={tab === text}
            className={cn(
              "-mb-px shrink-0 border-b-2 px-2 pb-2 pt-1 text-sm capitalize " +
                "transition-colors max-md:min-h-[2.75rem]",
              tab === text
                ? "border-accent text-ink"
                : "border-transparent text-ink-3 hover:text-ink-2",
            )}
            onClick={() => setTab(text)}
          >
            {text === "memory" ? "Memories" : text[0].toUpperCase() + text.slice(1)}
            {text !== "notes" && ` · ${text === "roles" ? roles.length : memories.length}`}
            {text === "roles" && proposals.length > 0 && (
              <span className="text-warn"> · {proposals.length} pending</span>
            )}
          </button>
        ))}
      </nav>
      {tab === "notes" ? (
        <section className="card p-4 max-md:p-3">
          <h3 className="mb-1 text-sm font-medium text-ink">Project notes</h3>
          <p className="mb-4 text-xs text-ink-3">
            Shared instructions included in new chats when project notes are enabled.
          </p>
          {notes}
        </section>
      ) : tab === "memory" ? (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <input
              className="input min-w-0 basis-48 flex-1"
              aria-label="Search memory"
              placeholder="Search memory…"
              value={textItem}
              onChange={(event) => setQ(event.target.value)}
            />
            <button className="btn btn-primary" onClick={() => setEdit("new")}>
              <Plus size={13} />
              Add memory
            </button>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter scope"
              className="input h-7 w-auto max-w-full py-0 text-xs max-md:h-9"
              value={scope}
              onChange={(event) => setScope(event.target.value)}
            >
              <option value="all">All scopes</option>
              <option value="project">Project</option>
              {store.state.workstreams
                .filter((workstream) => workstream.project_id === projectId)
                .map((workstream) => (
                  <option key={workstream.id} value={workstream.id}>
                    {workstream.name}
                  </option>
                ))}
              <option value="chats">Chats</option>
            </select>
            <select
              className="input h-7 w-auto max-w-full py-0 text-xs max-md:h-9"
              aria-label="Filter kind"
              value={kind}
              onChange={(event) => setKind(event.target.value)}
            >
              <option value="">All kinds</option>
              {Object.keys(kindIcons).map((keyItem) => (
                <option key={keyItem}>{keyItem}</option>
              ))}
            </select>
            <select
              className="input h-7 w-auto max-w-full py-0 text-xs max-md:h-9"
              aria-label="Filter source"
              value={source}
              onChange={(event) => setSource(event.target.value)}
            >
              <option value="">All sources</option>
              {Object.entries(sources).map(([keyItem, label]) => (
                <option key={keyItem} value={keyItem}>
                  {label}
                </option>
              ))}
            </select>
            <label className="flex items-center gap-1.5 text-xs text-ink-2 max-md:min-h-[2.75rem]">
              <input
                type="checkbox"
                checked={disabled}
                onChange={(event) => setDisabled(event.target.checked)}
              />
              Show disabled
            </label>
          </div>
          {edit === "new" && (
            <MemoryForm
              projectId={projectId}
              initialScope={scope === "all" || scope === "chats" ? "project" : scope}
              onDone={done}
            />
          )}
          <div
            className={cn(
              rows.length > 0 &&
                "divide-y divide-line overflow-hidden rounded-xl border border-line bg-panel",
            )}
          >
            {rows.map((row) =>
              edit !== "new" && edit?.id === row.id ? (
                <MemoryForm
                  key={row.id}
                  projectId={projectId}
                  memory={row}
                  initialScope={scope}
                  onDone={done}
                />
              ) : (
                <MemoryCard
                  key={row.id}
                  memory={row}
                  onEdit={() => setEdit(row)}
                  reload={reload}
                  titleOf={(id) => memories.find((memory) => memory.id === id)?.title}
                />
              ),
            )}
            {!rows.length && (
              <div
                className={
                  "rounded-xl border border-dashed border-line p-10 text-center text-sm " +
                  "text-ink-3 max-md:p-6"
                }
              >
                No memories in this scope. Add one or import CLI memory.
              </div>
            )}
          </div>
        </>
      ) : (
        <>
          <div className="flex justify-end gap-2">
            <button className="btn btn-primary" onClick={() => setRoleEdit("new")}>
              <Plus size={13} />
              New role
            </button>
          </div>
          {roleEdit === "new" && <RoleForm projectId={projectId} onDone={done} />}
          {proposals.length > 0 &&
            (reviewing ? (
              <RoleRefresh
                proposals={proposals}
                onChanged={() => {
                  void loadProposals();
                  void reload();
                }}
                onClose={() => setReviewing(false)}
              />
            ) : (
              <button className="btn" onClick={() => setReviewing(true)}>
                Review role changes · {proposals.length}
              </button>
            ))}
          <div className="space-y-3">
            {roles.map((roleItem) =>
              roleEdit !== "new" && roleEdit?.id === roleItem.id ? (
                <RoleForm key={roleItem.id} projectId={projectId} role={roleItem} onDone={done} />
              ) : (
                <article
                  data-testid="role-card"
                  key={roleItem.id}
                  className="card space-y-3 p-4 max-md:p-3"
                >
                  <div className="flex items-center gap-2">
                    <Shield size={15} className="shrink-0 text-accent" />
                    <h3 className="min-w-0 flex-1 truncate font-medium text-ink">
                      {roleItem.name}
                    </h3>
                    {roleItem.is_project_default && (
                      <span className="pill pill-accent">Project default</span>
                    )}
                    <label className="flex items-center gap-1 text-xs">
                      <input
                        type="checkbox"
                        role="switch"
                        aria-label={`Enable ${roleItem.name}`}
                        checked={roleItem.enabled}
                        onChange={(event) =>
                          api
                            .updateRole(roleItem.id, { enabled: event.target.checked })
                            .then(reload)
                            .catch(reportMemoryError)
                        }
                      />
                      Enabled
                    </label>
                  </div>
                  <p className="text-sm text-ink-2">{roleItem.description}</p>
                  <div className="flex flex-wrap gap-1">
                    {roleItem.workstream_ids.map((id) => (
                      <span className="pill" key={id}>
                        Default · {store.workstream(id)?.name ?? id}
                      </span>
                    ))}
                  </div>
                  <details>
                    <summary className="cursor-pointer text-xs text-ink-3">Instructions</summary>
                    <div className="pt-3">
                      <Markdown text={roleItem.instructions_md} />
                    </div>
                  </details>
                  <div className="flex justify-end gap-2">
                    <button className="btn" onClick={() => setRoleEdit(roleItem)}>
                      <Pencil size={12} />
                      Edit role
                    </button>
                    <button
                      className="icon-btn"
                      aria-label={`Delete ${roleItem.name}`}
                      onClick={async () => {
                        if (
                          await confirmDialog({
                            title: "Delete role?",
                            body: roleItem.name,
                            danger: true,
                          })
                        )
                          api.deleteRole(roleItem.id).then(reload).catch(reportMemoryError);
                      }}
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </article>
              ),
            )}
          </div>
        </>
      )}
      {!workstreamId && projectItem && (
        <Disclosure
          title="Agent memory"
          icon={Brain}
          summary="Browse CLAUDE.md and files on the node"
        >
          <AgentMemoryBrowser
            project={projectItem}
            node={store.state.nodes.find((node) => node.id === projectItem.node_id)}
          />
        </Disclosure>
      )}
    </>
  );
  if (embedded) return <div className="min-w-0 space-y-4">{body}</div>;
  return (
    <div className="h-full overflow-y-auto">
      <div className="page max-w-5xl">{body}</div>
    </div>
  );
}
