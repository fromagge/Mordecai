import { useState } from "react";
import type { RoutineSchedule } from "@/types";
import { useStore } from "@/store/storeContext";
import { agentLabel } from "@/lib/format/agent";

const localTZ = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";
export function scheduleLabel(routineSchedule: RoutineSchedule) {
  switch (routineSchedule.kind) {
    case "daily":
      return `Every day at ${routineSchedule.time}`;
    case "weekdays":
      return `Weekdays at ${routineSchedule.time}`;
    case "interval":
      return routineSchedule.hours === 1 ? "Every hour" : `Every ${routineSchedule.hours} hours`;
    default:
      return "When you start it";
  }
}
export type Draft = {
  title: string;
  instructions_md: string;
  schedule: RoutineSchedule;
  agent: string;
};
export function RoutineForm({
  projectId,
  initial,
  onDone,
  onCancel,
  submitLabel,
}: {
  projectId: string;
  initial: Draft;
  onDone: (draft: Draft) => Promise<unknown>;
  onCancel: () => void;
  submitLabel: string;
}) {
  const store = useStore();
  const project = store.state.projects.find((project) => project.id === projectId);
  const agents = store.state.nodes.find((node) => node.id === project?.node_id)?.agents ?? [];
  const [draft, setD] = useState(initial);
  const [busy, setBusy] = useState(false);
  const sched = draft.schedule;
  const setSched = (partial: Partial<RoutineSchedule>) =>
    setD({ ...draft, schedule: { ...sched, ...partial } });
  const kind = (kindItem: RoutineSchedule["kind"]) =>
    setSched(
      kindItem === "interval"
        ? { kind: kindItem, hours: sched.hours || 6 }
        : kindItem === "manual"
          ? { kind: kindItem }
          : { kind: kindItem, time: sched.time || "08:00", tz: sched.tz || localTZ() },
    );
  const ok = draft.title.trim() && draft.instructions_md.trim();
  const submit = () => {
    if (!ok) return;
    setBusy(true);
    onDone({ ...draft, title: draft.title.trim() }).finally(() => setBusy(false));
  };
  return (
    <div className="space-y-2">
      <input
        className="input"
        placeholder="Name, e.g. Morning updates"
        value={draft.title}
        onChange={(event) => setD({ ...draft, title: event.target.value })}
        aria-label="Routine name"
      />
      <textarea
        className="input min-h-[7rem] text-xs"
        aria-label="Routine instructions"
        value={draft.instructions_md}
        onChange={(event) => setD({ ...draft, instructions_md: event.target.value })}
        placeholder={
          "What should the agent do each time? (Markdown)\n" +
          "e.g. Check my Slack DMs and mentions, my Jira tickets in the current sprint " +
          "and my open PRs. Give me a short list of what changed and what needs me."
        }
        onKeyDown={(event) => {
          if (event.key === "Enter" && (event.metaKey || event.ctrlKey)) {
            event.preventDefault();
            submit();
          }
        }}
      />
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <label className="flex items-center gap-1.5 text-ink-2">
          Runs
          <select
            className="input h-8 w-auto py-0 text-xs"
            aria-label="Schedule"
            value={sched.kind}
            onChange={(event) => kind(event.target.value as RoutineSchedule["kind"])}
          >
            <option value="manual">Only when I start it</option>
            <option value="daily">Every day</option>
            <option value="weekdays">On weekdays</option>
            <option value="interval">Every few hours</option>
          </select>
        </label>
        {(sched.kind === "daily" || sched.kind === "weekdays") && (
          <label className="flex items-center gap-1.5 text-ink-2">
            at
            <input
              type="time"
              className="input h-8 w-auto py-0 text-xs"
              aria-label="Time"
              value={sched.time ?? "08:00"}
              onChange={(event) => setSched({ time: event.target.value })}
            />
            <span className="text-2xs text-ink-4" title="Time zone">
              {sched.tz}
            </span>
          </label>
        )}
        {sched.kind === "interval" && (
          <label className="flex items-center gap-1.5 text-ink-2">
            every
            <input
              type="number"
              min={1}
              max={720}
              className="input h-8 w-16 py-0 text-xs"
              aria-label="Hours"
              value={sched.hours ?? 6}
              onChange={(event) =>
                setSched({ hours: Math.max(1, Number(event.target.value) || 1) })
              }
            />
            hours
          </label>
        )}
        {agents.length > 1 && (
          <label className="flex items-center gap-1.5 text-ink-2">
            Agent
            <select
              className="input h-8 w-auto py-0 text-xs"
              aria-label="Agent"
              value={draft.agent}
              onChange={(event) => setD({ ...draft, agent: event.target.value })}
            >
              <option value="">Project default</option>
              {agents.map((agent) => (
                <option key={agent.name} value={agent.name}>
                  {agentLabel(agent.name, agents)}
                </option>
              ))}
            </select>
          </label>
        )}
        <span className="ml-auto flex gap-2">
          <button className="btn" onClick={onCancel}>
            Cancel
          </button>
          <button className="btn btn-primary gap-1.5" disabled={!ok || busy} onClick={submit}>
            {submitLabel}
          </button>
        </span>
      </div>
    </div>
  );
}
