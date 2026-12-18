import {
  AlertTriangle,
  Cpu,
  Download,
  Gauge,
  Loader2,
  PanelBottom,
  PanelRight,
  PauseCircle,
  Repeat,
  Sparkles,
  BookOpen,
} from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { api } from "@/api/client";
import type { Job, LimitsOverview } from "@/types";
import { agentLabel } from "@/lib/format/agent";
import { limitNotes } from "@/features/chat/limits";
import { aiName, aiSettingsPath } from "@/lib/aiHealth";
import { cn } from "@/lib/util";
import { capitalize } from "@/lib/format/text";
import { duration, resumes } from "@/lib/format/time";
import { useStore } from "@/store/storeContext";
import { ProgressBar } from "@/components/ui/indicators";

const jobIcon = (kind: Job["kind"]) =>
  kind === "import" ? Download : kind === "analyze" ? Sparkles : BookOpen;
const jobProgressLabel = (kind: Job["kind"]) =>
  kind === "import" ? "Importing" : kind === "analyze" ? "Analyzing" : "Digesting";
const jobName = (kind: Job["kind"]) =>
  kind === "import"
    ? "Import"
    : kind === "analyze"
      ? "Analysis"
      : kind === "digest"
        ? "Digest"
        : "Memory";
const aiAgo = (iso?: string) => (iso ? duration(Math.max(0, Date.now() - Date.parse(iso))) : "");
const secondsTo = (iso?: string) =>
  Math.max(0, Math.ceil((Date.parse(iso ?? "") - Date.now()) / 1000));

/** Agent limits across nodes, asked again every two minutes and whenever `poke` changes. */
function useLimits(poke: unknown) {
  const [limits, setLimits] = useState<LimitsOverview>();
  useEffect(() => {
    let live = true;
    const load = () =>
      api.limits().then(
        (limitsOverview) => live && setLimits(limitsOverview),
        () => {},
      );
    load();
    const setIntervalItem = setInterval(load, 120_000);
    return () => {
      live = false;
      clearInterval(setIntervalItem);
    };
  }, [poke]);
  return limits;
}

export default function StatusBar() {
  const {
    state,
    jobs,
    panel,
    setPanel,
    permCount,
    connected,
    activeKey,
    ctxOpen,
    setCtxOpen,
    project,
  } = useStore();
  const navigate = useNavigate();
  const waiting = state.sessions.reduce((total, session) => total + permCount(session), 0);
  const active = jobs.filter((j) => j.status === "running");
  const paused = jobs.filter((j) => j.status === "paused");
  const failed = jobs
    .filter((j) => j.status !== "running" && j.status !== "paused")
    .slice(-1)
    .filter((j) => j.status === "error");
  const chat = activeKey?.startsWith("session:")
    ? state.sessions.find((session) => `session:${session.id}` === activeKey)
    : undefined;
  // A hit limit (and who covers it) only matters on a chat run by that agent or its fallback.
  const notes = limitNotes(useLimits(paused.map((j) => j.id + j.retry_at).join())).filter(
    (note) =>
      note.level !== "limited" ||
      (!!chat &&
        note.agent.projects.includes(chat.project_id) &&
        (chat.agent === note.agent.agent ||
          chat.agent === project(chat.project_id)?.fallback_agent)),
  );
  const note = notes[0];
  const aiBad = (state.ai_health ?? []).filter((s) => s.status === "slow" || s.status === "down");
  const coverName = note?.agent.projects.map((id) => project(id)?.fallback_agent).find(Boolean);
  const cover = coverName && agentLabel(coverName);
  return (
    <footer
      className={
        "flex h-6 shrink-0 items-center gap-3 border-t border-line bg-panel px-2.5 text-2xs " +
        "text-ink-3"
      }
      aria-label="Status bar"
    >
      <span
        className="flex items-center gap-1.5"
        title={connected ? "Hub online" : "Hub offline — retrying…"}
      >
        <span
          className={cn("h-1.5 w-1.5 rounded-full", connected ? "bg-ok" : "animate-pulse bg-err")}
        />
        {connected ? "" : "Reconnecting"}
      </span>
      {active.map((j) => {
        const Icon = jobIcon(j.kind);
        return (
          <button
            key={j.id}
            className="flex items-center gap-1.5 text-ink-2 hover:text-white"
            title={j.message || jobProgressLabel(j.kind)}
            onClick={() => navigate(`/p/${j.project_id}`)}
          >
            <Loader2 size={11} className="animate-spin text-accent" />
            <Icon size={11} />
            <span className="max-[800px]:hidden">
              {jobProgressLabel(j.kind)} {project(j.project_id)?.name ?? ""}
            </span>
            <ProgressBar done={j.done} total={j.total} className="w-16" />
            <span className="font-mono text-3xs text-ink-3">
              {j.total ? `${j.done}/${j.total}` : "…"}
            </span>
          </button>
        );
      })}
      {paused.map((j) => (
        <button
          key={j.id}
          className="flex items-center gap-1 text-warn hover:text-warn"
          title={j.message}
          onClick={() => navigate(`/p/${j.project_id}/agents`)}
        >
          <PauseCircle size={11} />
          <span className="max-[800px]:hidden">
            {jobName(j.kind)} paused
            {project(j.project_id) ? ` · ${project(j.project_id)!.name}` : ""} ·
          </span>{" "}
          resumes {resumes(j.retry_at, secondsTo(j.retry_at))}
        </button>
      ))}
      {!active.length &&
        !paused.length &&
        failed.map((j) => (
          <button
            key={j.id}
            className="flex items-center gap-1 text-err hover:text-err"
            title={j.error || j.message}
            onClick={() => navigate(`/p/${j.project_id}`)}
          >
            <AlertTriangle size={11} />
            {jobName(j.kind)} failed
            {project(j.project_id) ? ` · ${project(j.project_id)!.name}` : ""}
          </button>
        ))}
      <div className="flex-1" />
      {aiBad.map((s) => (
        <button
          key={s.service}
          className={cn(
            "flex items-center gap-1",
            s.status === "down" ? "text-err hover:text-err" : "text-warn hover:text-warn",
          )}
          title={[
            `${aiName[s.service]} ${s.status}${s.since ? ` for ${aiAgo(s.since)}` : ""}`,
            s.error && capitalize(s.error),
          ]
            .filter(Boolean)
            .join("\n")}
          aria-label={`${aiName[s.service]} ${s.status}`}
          onClick={() => navigate(aiSettingsPath(s.service))}
        >
          <Cpu size={11} />
          <span>
            {aiName[s.service]}
            <span className="max-[640px]:hidden">
              {s.status === "down" ? " down" : ` slow · ${s.median_ms} ms`}
            </span>
          </span>
        </button>
      ))}
      {note && (
        <button
          className={cn(
            "flex items-center gap-1.5",
            note.weekly && note.level !== "limited"
              ? "font-medium text-dire hover:text-dire"
              : note.level === "limited" || note.level === "held"
                ? "text-warn hover:text-warn"
                : "hover:text-ink",
          )}
          title={notes
            .map(
              (note) =>
                `${note.text}${
                  note.agent.projects.length
                    ? ` (${note.agent.projects
                        .map((id) => project(id)?.name)
                        .filter(Boolean)
                        .join(", ")})`
                    : ""
                }: ${note.detail}`,
            )
            .join("\n")}
          aria-label={`Agent limits: ${note.text}`}
          onClick={() => note.agent.projects[0] && navigate(`/p/${note.agent.projects[0]}/agents`)}
        >
          {note.level === "limited" && cover ? <Repeat size={11} /> : <Gauge size={11} />}
          <span className="max-[640px]:hidden">
            {note.level === "limited"
              ? cover
                ? `${cover} covering for ${agentLabel(note.agent.agent)}`
                : `${agentLabel(note.agent.agent)} at its limit`
              : note.text}
          </span>
          {note.level === "limited" && note.agent.pause ? (
            <span className="rounded bg-warn/10 px-1 font-mono tabular-nums">
              {duration(Math.max(0, Date.parse(note.agent.pause.retry_at) - Date.now()))}
            </span>
          ) : (
            <span className="min-[641px]:hidden">{note.pct}%</span>
          )}
        </button>
      )}
      {waiting > 0 && (
        <button
          className="flex items-center gap-1 text-warn hover:text-warn"
          title="Chats waiting for your approval"
          onClick={() => navigate("/")}
        >
          <AlertTriangle size={11} />
          {waiting} waiting
        </button>
      )}
      {activeKey?.startsWith("session:") && (
        <button
          className={cn(
            "flex items-center gap-1 rounded px-1 hover:bg-white/[0.06] hover:text-ink",
            ctxOpen && "text-ink-2",
          )}
          title="Toggle context panel (Ctrl+I)"
          onClick={() => setCtxOpen(!ctxOpen)}
        >
          <PanelRight size={12} />
          Context
        </button>
      )}
      <button
        aria-label="Toggle terminal panel"
        title="Toggle terminal panel (Ctrl+`)"
        aria-pressed={panel.open}
        className={cn(
          "flex items-center gap-1 rounded px-1 hover:bg-white/[0.06] hover:text-ink",
          panel.open && "text-ink",
        )}
        onClick={() => setPanel((panelState) => ({ ...panelState, open: !panelState.open }))}
      >
        <PanelBottom size={12} />
        Terminal
      </button>
    </footer>
  );
}
