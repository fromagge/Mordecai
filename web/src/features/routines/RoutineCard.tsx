import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  ChevronDown,
  ChevronRight,
  Clock,
  Lightbulb,
  MessageSquare,
  Pencil,
  Play,
  Repeat,
  Trash2,
} from "lucide-react";
import { api } from "@/api/client";
import type { Routine, RoutineRun } from "@/types";
import Markdown from "@/components/ui/Markdown";
import { confirmDialog, toastError } from "@/components/ui/Dialogs";
import { cn } from "@/lib/util";
import { timeOrWeekdayDateTime } from "@/lib/format/time";
import { useStore } from "@/store/storeContext";
import { RoutineForm, scheduleLabel } from "./RoutineForm";
import { StatusDot } from "@/components/ui/status";
import { agentLabel } from "@/lib/format/agent";

function Runs({ routine }: { routine: Routine }) {
  const store = useStore();
  const [runs, setRuns] = useState<RoutineRun[] | null>(null);
  useEffect(() => {
    api.routineRuns(routine.id).then(setRuns, toastError);
  }, [routine.id, routine.runs]);
  if (!runs) return <div className="skeleton h-4 w-40" />;
  if (!runs.length) return <div className="text-2xs text-ink-4">No runs yet.</div>;
  return (
    <ul className="space-y-1">
      {runs.slice(0, 10).map((run) => {
        const sessionItem = store.session(run.session_id);
        return (
          <li key={run.session_id} className="flex items-center gap-2 text-xs">
            {sessionItem ? (
              <StatusDot status={sessionItem.status} />
            ) : (
              <span className="h-2 w-2 shrink-0" />
            )}
            {sessionItem ? (
              <Link
                to={`/s/${sessionItem.id}`}
                onClick={() => store.openTab({ kind: "session", id: sessionItem.id })}
                className="min-w-0 truncate text-ink-2 hover:text-ink"
              >
                {sessionItem.title}
              </Link>
            ) : (
              <span className="italic text-ink-4">Chat deleted</span>
            )}
            <span className="shrink-0 text-2xs text-ink-4">
              {run.trigger} · {timeOrWeekdayDateTime(run.started_at)}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
export function RoutineCard({ routineItem }: { routineItem: Routine }) {
  const store = useStore();
  const [editing, setEditing] = useState(false);
  const [open, setOpen] = useState(false);
  const [starting, setStarting] = useState(false);
  const last = routineItem.last_session_id ? store.session(routineItem.last_session_id) : undefined;
  const busy = last?.status === "running";
  const start = () => {
    setStarting(true);
    api
      .runRoutine(routineItem.id)
      .then((session) => store.openTab({ kind: "session", id: session.id }), toastError)
      .finally(() => setStarting(false));
  };
  const remove = async () => {
    if (
      await confirmDialog({
        title: "Delete this routine?",
        body: `${routineItem.title} and what it learned. Its past chats stay.`,
        confirmLabel: "Delete",
        danger: true,
      })
    )
      api.deleteRoutine(routineItem.id).catch(toastError);
  };
  const learnings = routineItem.learnings_md.trim();
  return (
    <li
      className={cn(
        "card group p-4 max-md:p-3",
        !routineItem.enabled && routineItem.schedule.kind !== "manual" && "opacity-70",
      )}
      data-testid="routine"
    >
      {editing ? (
        <RoutineForm
          projectId={routineItem.project_id}
          submitLabel="Save"
          initial={{
            title: routineItem.title,
            instructions_md: routineItem.instructions_md,
            schedule: routineItem.schedule,
            agent: routineItem.agent,
          }}
          onDone={(draft) =>
            api.updateRoutine(routineItem.id, draft).then(() => setEditing(false), toastError)
          }
          onCancel={() => setEditing(false)}
        />
      ) : (
        <div className="flex items-start gap-3">
          <Repeat size={15} className="mt-0.5 shrink-0 text-ink-3" />
          <div className="min-w-0 flex-1 space-y-1.5">
            <div className="text-sm font-medium text-ink">{routineItem.title}</div>
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-2xs text-ink-3">
              <span className="flex items-center gap-1">
                <Clock size={11} />
                {scheduleLabel(routineItem.schedule)}
              </span>
              {routineItem.schedule.kind !== "manual" &&
                (routineItem.enabled ? (
                  routineItem.next_run_at && (
                    <span title={new Date(routineItem.next_run_at).toLocaleString()}>
                      Next {timeOrWeekdayDateTime(routineItem.next_run_at)}
                    </span>
                  )
                ) : (
                  <span className="text-warn/80">Paused</span>
                ))}
              {routineItem.agent && <span>{agentLabel(routineItem.agent)}</span>}
              <span>
                {routineItem.runs === 0
                  ? "Never run"
                  : `${routineItem.runs} run${routineItem.runs > 1 ? "s" : ""}`}
              </span>
              {last && (
                <Link
                  to={`/s/${last.id}`}
                  onClick={() => store.openTab({ kind: "session", id: last.id })}
                  className="flex min-w-0 items-center gap-1 hover:text-ink-2"
                  title="Open the last run"
                >
                  <MessageSquare size={11} />
                  <span className="max-w-[16rem] truncate">
                    Last {timeOrWeekdayDateTime(routineItem.last_run_at)}
                  </span>
                </Link>
              )}
              {learnings && (
                <span className="flex items-center gap-1 text-warn/80">
                  <Lightbulb size={11} />
                  Learning
                </span>
              )}
            </div>
            <button
              className="flex items-center gap-1 text-btn text-2xs"
              onClick={() => setOpen(!open)}
              aria-expanded={open}
            >
              {open ? <ChevronDown size={11} /> : <ChevronRight size={11} />}Instructions, learnings
              and runs
            </button>
            {open && (
              <div className="space-y-3 pt-1">
                <Markdown
                  text={routineItem.instructions_md}
                  className={
                    "text-[0.8125rem] text-ink-2 prose-p:my-1 prose-p:leading-6 " +
                    "prose-ul:my-1 prose-li:my-0"
                  }
                />
                <div className="rounded-lg border border-line bg-raised p-3">
                  <div
                    className={
                      "mb-1 flex items-center gap-1.5 text-2xs font-medium uppercase " +
                      "tracking-wide text-ink-3"
                    }
                  >
                    <Lightbulb size={11} />
                    What it has learned
                  </div>
                  {learnings ? (
                    <Markdown
                      text={learnings}
                      className="text-xs text-ink-2 prose-p:my-1 prose-ul:my-1 prose-li:my-0"
                    />
                  ) : (
                    <div className="text-xs text-ink-4">
                      Nothing yet. After each run the agent writes down what worked so the next one
                      is faster.
                    </div>
                  )}
                  {learnings && (
                    <button
                      className="mt-2 text-btn text-2xs"
                      onClick={async () => {
                        if (
                          await confirmDialog({
                            title: "Forget what it learned?",
                            body: "The next run starts from the instructions only.",
                            confirmLabel: "Forget",
                            danger: true,
                          })
                        )
                          api.updateRoutine(routineItem.id, { learnings_md: "" }).catch(toastError);
                      }}
                    >
                      Forget learnings
                    </button>
                  )}
                </div>
                <Runs routine={routineItem} />
              </div>
            )}
          </div>
          <div className="flex shrink-0 items-center gap-1">
            <button
              className="btn btn-primary gap-1.5"
              disabled={starting}
              title={
                busy
                  ? "The last run is still going; this starts another"
                  : "Run it now in a new chat"
              }
              onClick={start}
            >
              <Play size={12} />
              Start
            </button>
            {routineItem.schedule.kind !== "manual" && (
              <button
                className="btn"
                title={routineItem.enabled ? "Stop running on schedule" : "Run on schedule again"}
                onClick={() =>
                  api
                    .updateRoutine(routineItem.id, { enabled: !routineItem.enabled })
                    .catch(toastError)
                }
              >
                {routineItem.enabled ? "Pause" : "Resume"}
              </button>
            )}
            <button
              className="icon-btn h-7 w-7"
              aria-label="Edit routine"
              title="Edit"
              onClick={() => setEditing(true)}
            >
              <Pencil size={13} />
            </button>
            <button
              className="icon-btn h-7 w-7"
              aria-label="Delete routine"
              title="Delete"
              onClick={remove}
            >
              <Trash2 size={13} />
            </button>
          </div>
        </div>
      )}
    </li>
  );
}
