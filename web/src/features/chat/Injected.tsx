import { useMemo } from "react";
import { Link } from "react-router-dom";
import type { Session } from "@/types";
import { primaryTicket } from "@/lib/tree";
import { Block } from "./AnalysisView";
import { useSessionCache, useStore } from "@/store/storeContext";

export function Injected({ session: session }: { session: Session }) {
  const store = useStore();
  const { events } = useSessionCache(session.id);
  const received = useMemo(
    () =>
      [...events.values()]
        .filter((eventItem) => eventItem.event?.type === "switchboard_context")
        .reduce(
          (total, eventItem) =>
            total + (Array.isArray(eventItem.event.notes) ? eventItem.event.notes.length : 0),
          0,
        ),
    [events],
  );
  const workstreamItem = store.workstream(session.workstream_id);
  const ticket = primaryTicket(session);
  const projectItem = store.project(session.project_id);
  const waiting = session.notes_waiting ?? 0;
  const row = "contents";
  return (
    <Block title="Loaded at start" defaultOpen={false}>
      <dl className="grid grid-cols-[5.25rem_minmax(0,1fr)] gap-x-2 gap-y-1.5 text-xs">
        <div className={row}>
          <dt className="text-ink-3">Project</dt>
          <dd className={projectItem?.notes_md ? "text-ink-2" : "text-ink-4"}>
            {projectItem?.notes_md ? "Notes" : "No notes"}
          </dd>
        </div>
        <div className={row}>
          <dt className="text-ink-3">Workstream</dt>
          <dd className="min-w-0 truncate">
            {workstreamItem ? (
              <Link className="text-ink-2 hover:text-ink" to={`/w/${workstreamItem.id}`}>
                {workstreamItem.name} digest
              </Link>
            ) : (
              <span className="text-ink-4">None (unsorted)</span>
            )}
          </dd>
        </div>
        <div className={row}>
          <dt className="text-ink-3">Ticket</dt>
          <dd>
            {ticket ? (
              <Link
                className="text-ink-2 hover:text-ink"
                to={`/k/${encodeURIComponent(`${session.project_id}:${ticket}`)}`}
              >
                <span className="font-mono">{ticket}</span> digest
              </Link>
            ) : (
              <span className="text-ink-4">None</span>
            )}
          </dd>
        </div>
        <div className={row}>
          <dt className="text-ink-3">Notes</dt>
          <dd className={received || waiting ? "text-ink-2" : "text-ink-4"}>
            {received ? `${received} received` : "None received"}
            {waiting > 0 && <span className="text-warn"> · {waiting} waiting</span>}
          </dd>
        </div>
      </dl>
      <p className="mt-2.5 text-2xs leading-snug text-ink-4">
        The hub sends these, plus the workstream's other chats and Switchboard tools, when a Claude
        chat starts.
      </p>
    </Block>
  );
}
