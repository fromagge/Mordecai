import { MemoryJob } from "@/features/memory/MemoryJob";
import { useEffect, useState } from "react";
import { AlertTriangle, BookOpen, Download, Loader2, Plus, Sparkles, X } from "lucide-react";
import { api } from "@/api/client";
import type { Job, Project } from "@/types";
import { toast } from "@/components/ui/Dialogs";
import { agentKind } from "@/features/chat/ModelSelect";
import { CLAUDE_MODELS, COPILOT_MODELS } from "@/features/jira/TicketPicker";
import { cn } from "@/lib/util";
import { useStore } from "@/store/storeContext";
import { importHistory } from "@/lib/actions/projectActions";
import { Disclosure } from "@/components/ui/layout";
import { ProgressBar } from "@/components/ui/indicators";

export const splitList = (text: string) =>
  text
    .split(/[,\n]/)
    .map((text) => text.trim())
    .filter(Boolean);
const jobTitles: Record<Job["kind"], string> = {
  import: "Import history",
  analyze: "Analysis",
  digest: "Digests",
  memory: "Memory",
  memory_import: "CLI memory",
};
function JobRow({ j }: { j: Job }) {
  if (j.status === "paused") return <MemoryJob job={j} />;
  const Icon = j.kind === "import" ? Download : j.kind === "analyze" ? Sparkles : BookOpen;
  return (
    <div className="rounded-lg border border-line bg-black/20 px-3 py-2">
      <div className="flex items-center gap-2 text-xs">
        {j.status === "running" ? (
          <Loader2 size={12} className="animate-spin text-accent" />
        ) : j.status === "error" ? (
          <AlertTriangle size={12} className="text-err" />
        ) : (
          <Icon size={12} className="text-ok" />
        )}
        <span className="font-medium text-ink">{jobTitles[j.kind]}</span>
        <span className="min-w-0 flex-1 truncate text-ink-3">
          {j.error || j.message || (j.status === "done" ? "finished" : "")}
        </span>
        <span className="font-mono text-3xs text-ink-3">
          {j.total ? `${j.done}/${j.total}` : j.status}
        </span>
      </div>
      {j.status === "running" && <ProgressBar done={j.done} total={j.total} className="mt-2" />}
    </div>
  );
}
export function ImportSettings({
  project: project,
  className,
}: {
  project: Project;
  className?: string;
}) {
  const store = useStore();
  const [roots, setRoots] = useState<string[]>([]);
  const [auto, setAuto] = useState(true);
  const [model, setModel] = useState("sonnet");
  const [naming, setNaming] = useState("product");
  const [busy, setBusy] = useState(false);
  const reset = () => {
    setRoots(project.import_roots?.length ? project.import_roots : [project.default_cwd]);
    setAuto(project.auto_analyze ?? true);
    setModel(project.analysis_model || "sonnet");
    setNaming(project.workstream_naming || "product");
  };
  useEffect(reset, [
    project.id,
    project.import_roots?.join("\n"),
    project.auto_analyze,
    project.analysis_model,
    project.default_cwd,
    project.workstream_naming,
  ]);
  const jobs = store.jobs.filter((j) => j.project_id === project.id);
  const importing = jobs.some((j) => j.kind === "import" && j.status === "running");
  const known =
    agentKind(store.state, project.node_id, project.default_agent) === "copilot"
      ? COPILOT_MODELS.filter((text) => text !== "auto")
      : CLAUDE_MODELS;
  const models = known.includes(model) ? known : [model, ...known];
  const dirty =
    JSON.stringify(roots.filter(Boolean)) !==
      JSON.stringify(project.import_roots?.length ? project.import_roots : [project.default_cwd]) ||
    auto !== (project.auto_analyze ?? true) ||
    model !== (project.analysis_model || "sonnet") ||
    naming !== (project.workstream_naming || "product");
  const apply = async () => {
    setBusy(true);
    try {
      await api.updateProject(project.id, {
        import_roots: roots.map((root) => root.trim()).filter(Boolean),
        auto_analyze: auto,
        analysis_model: model.trim() || "sonnet",
        workstream_naming: naming,
      });
      await store.refresh();
      toast("Knowledge settings updated", "ok");
    } catch (error: any) {
      toast(`Could not update: ${error?.message ?? error}`, "error");
    } finally {
      setBusy(false);
    }
  };
  const running = jobs.find((j) => j.status === "running");
  const summary = running
    ? `${jobTitles[running.kind]} ${running.total ? `${running.done}/${running.total}` : "running"}`
    : `${project.import_roots?.length || 1} import root` +
      `${(project.import_roots?.length || 1) === 1 ? "" : "s"} · ` +
      `auto-analyze ${(project.auto_analyze ?? true) ? "on" : "off"} · ${project.analysis_model || "sonnet"}`;
  return (
    <Disclosure
      title="History & analysis"
      icon={Download}
      persist="proj.import"
      summary={summary}
      className={className}
      actions={
        <button
          className="btn btn-sm"
          disabled={importing}
          onClick={() => importHistory(store, project)}
        >
          {importing ? <Loader2 size={12} className="animate-spin" /> : <Download size={12} />}
          Import history
        </button>
      }
    >
      <div className="space-y-4">
        {jobs.length > 0 && (
          <div className="space-y-2">
            {jobs.map((j) => (
              <JobRow key={j.id} j={j} />
            ))}
          </div>
        )}
        <div>
          <label className="label">
            Import roots{" "}
            <span className="font-normal text-ink-4">
              · CLI transcripts whose cwd is under one of these are imported
            </span>
          </label>
          <div className="space-y-1.5">
            {roots.map((root, i) => (
              <div key={i} className="flex gap-1.5">
                <input
                  className="input font-mono text-xs"
                  value={root}
                  placeholder="~/work/acme"
                  aria-label={`Import root ${i + 1}`}
                  onChange={(event) =>
                    setRoots((items) =>
                      items.map((item, index) => (index === i ? event.target.value : item)),
                    )
                  }
                />
                <button
                  className="icon-btn h-[1.875rem] w-[1.875rem]"
                  aria-label="Remove import root"
                  onClick={() => setRoots((items) => items.filter((_, index) => index !== i))}
                >
                  <X size={13} />
                </button>
              </div>
            ))}
            <button className="btn btn-ghost" onClick={() => setRoots((items) => [...items, ""])}>
              <Plus size={13} />
              Add root
            </button>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3 max-[640px]:grid-cols-1">
          <div>
            <label className="label">Analysis model</label>
            <select
              className="input"
              value={model}
              onChange={(event) => setModel(event.target.value)}
              aria-label="Analysis model"
            >
              {models.map((model) => (
                <option key={model} value={model}>
                  {model}
                </option>
              ))}
            </select>
          </div>
          <label className="flex cursor-pointer items-end gap-2.5 pb-1.5 text-sm text-ink-2">
            <button
              type="button"
              role="switch"
              aria-checked={auto}
              aria-label="Auto-analyze chats"
              onClick={() => setAuto(!auto)}
              className={cn(
                "relative h-5 w-9 shrink-0 rounded-full border transition-colors",
                auto ? "border-accent/60 bg-accent/70" : "border-white/15 bg-white/[0.06]",
              )}
            >
              <span
                className={cn(
                  "absolute left-0 top-0.5 h-3.5 w-3.5 rounded-full bg-white shadow " +
                    "transition-transform",
                  auto ? "translate-x-[1.0625rem]" : "translate-x-0.5",
                )}
              />
            </button>
            <span>
              Auto-analyze chats{" "}
              <span className="block text-2xs text-ink-3">
                After 2 min quiet with ≥10 new events
              </span>
            </span>
          </label>
        </div>
        <div>
          <label className="label">Workstreams from folders</label>
          <select
            className="input"
            value={naming}
            onChange={(event) => setNaming(event.target.value)}
            aria-label="Workstream naming"
          >
            <option value="product">
              Group service repos into products (sample-tracker-svc + -ui → Sample Tracker)
            </option>
            <option value="repo">
              One per git repository, literal folder name; worktrees and their branch tickets fold
              into it
            </option>
          </select>
        </div>
        <div className="flex justify-end gap-2">
          {dirty && (
            <button className="btn btn-ghost" onClick={reset}>
              Discard
            </button>
          )}
          <button className="btn" disabled={!dirty || busy} onClick={apply}>
            {busy && <Loader2 size={13} className="animate-spin" />}Save settings
          </button>
        </div>
      </div>
    </Disclosure>
  );
}
