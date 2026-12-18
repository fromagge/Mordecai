import { Link } from "react-router-dom";
import { Check, Circle, Clock, MessageCircle, OctagonAlert } from "lucide-react";
import type { Session } from "@/types";
import { formatTokens } from "@/lib/longChat";
import { cn } from "@/lib/util";

type TaskState = "done" | "working" | "waiting" | "queued" | "blocked";

export function taskState(session: Session): TaskState {
  switch (session.task_state) {
    case "done":
      return "done";
    case "blocked":
      return "blocked";
    case "queued":
      return "queued";
  }
  // Working: running a turn, or between turns waiting on the user.
  return session.status === "running" ? "working" : "waiting";
}

const stateLabel: Record<TaskState, string> = {
  done: "Done",
  working: "Working",
  waiting: "Needs you",
  queued: "Queued",
  blocked: "Blocked",
};

function StateIcon({ state }: { state: TaskState }) {
  if (state === "done") return <Check size={13} className="text-ok" aria-hidden />;
  if (state === "working")
    return (
      <span className="relative inline-flex h-[13px] w-[13px] items-center justify-center">
        <span className="absolute h-2 w-2 animate-ping rounded-full bg-warn/50" />
        <span className="relative h-1.5 w-1.5 rounded-full bg-warn" />
      </span>
    );
  if (state === "waiting") return <MessageCircle size={13} className="text-accent" aria-hidden />;
  if (state === "blocked") return <OctagonAlert size={13} className="text-err" aria-hidden />;
  return <Clock size={13} className="text-ink-4" aria-hidden />;
}

const shortModel = (model?: string) => {
  const name = (model ?? "").toLowerCase();
  if (name.includes("haiku")) return "Haiku";
  if (name.includes("sonnet")) return "Sonnet";
  if (name.includes("opus")) return "Opus";
  if (name.includes("fable")) return "Fable";
  return model ? model.charAt(0).toUpperCase() + model.slice(1) : "";
};

/** The tasks a planning chat split its work into, live, under the chat. */
export function PlanTree({
  tasks,
  onOpen,
}: {
  tasks: Session[];
  onOpen: (session: Session) => void;
}) {
  if (!tasks.length) return null;
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const rows = tasks.map((task) => ({ task, state: taskState(task) }));
  const done = rows.filter((row) => row.state === "done").length;
  const total = tasks.reduce((sum, task) => sum + (task.tokens_total ?? 0), 0);
  return (
    <section
      aria-label="Plan tasks"
      className="mt-5 overflow-hidden rounded-lg border border-line bg-raised font-sans"
    >
      <header className="flex items-center gap-2 border-b border-line px-3 py-2 text-xs">
        <span className="font-medium text-ink">Split into {tasks.length} chats</span>
        <span className="text-ink-3">
          {done}/{tasks.length} done
        </span>
        <div className="flex-1" />
        <div className="h-1 w-16 overflow-hidden rounded-full bg-white/[0.08]" aria-hidden>
          <div
            className="h-full rounded-full bg-ok"
            style={{ width: `${(done / tasks.length) * 100}%` }}
          />
        </div>
      </header>
      <ol className="relative py-1">
        {rows.map(({ task, state }, index) => {
          const deps = (task.depends_on ?? [])
            .map((id) => byId.get(id))
            .filter((dep): dep is Session => !!dep);
          const last = index === rows.length - 1;
          return (
            <li key={task.id} className="relative flex items-start gap-2 py-1.5 pl-3 pr-3">
              <span
                aria-hidden
                className={cn(
                  "absolute left-[18px] top-0 w-px bg-white/[0.1]",
                  last ? "h-3.5" : "h-full",
                )}
              />
              <span className="relative z-10 mt-[3px] flex h-[13px] w-[13px] shrink-0 items-center justify-center rounded-full bg-raised">
                <StateIcon state={state} />
              </span>
              <div className="min-w-0 flex-1">
                <Link
                  to={`/s/${task.id}`}
                  onClick={() => onOpen(task)}
                  className={cn(
                    "block truncate text-sm hover:text-ink hover:underline",
                    state === "done" ? "text-ink-2" : "text-ink",
                  )}
                >
                  {task.title}
                </Link>
                <div className="flex flex-wrap items-center gap-x-2 text-2xs text-ink-4">
                  <span
                    className={
                      state === "working"
                        ? "text-warn"
                        : state === "blocked"
                          ? "text-err"
                          : undefined
                    }
                  >
                    {stateLabel[state]}
                  </span>
                  {deps.length > 0 && (
                    <span className="truncate">
                      After {deps.map((dep) => `“${dep.title}”`).join(", ")}
                    </span>
                  )}
                </div>
              </div>
              <span className="mt-0.5 shrink-0 text-2xs text-ink-3">{shortModel(task.model)}</span>
              <span
                title={
                  task.tokens_total
                    ? `${task.tokens_total.toLocaleString()} tokens used`
                    : "No token count yet"
                }
                className="mt-0.5 w-10 shrink-0 text-right text-2xs tabular-nums text-ink-3"
              >
                {task.tokens_total ? formatTokens(task.tokens_total) : "—"}
              </span>
            </li>
          );
        })}
      </ol>
      <footer className="flex items-center gap-1.5 border-t border-line px-3 py-2 text-2xs text-ink-3">
        <Circle size={6} className="fill-current" aria-hidden />
        <span className="whitespace-nowrap">
          {formatTokens(total)} tokens across {tasks.length} chats
        </span>
        <span className="hidden truncate text-ink-4 sm:inline">
          · Each started from a short brief, not this chat
        </span>
      </footer>
    </section>
  );
}
