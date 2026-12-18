import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Check } from "lucide-react";
import { api } from "@/api/client";
import type { Session } from "@/types";
import { childChip, chipLabel, type ChildChip, type ChildInfo } from "./childState";

const line = "flex min-w-0 items-baseline gap-1.5 font-sans text-xs text-ink-3";

/** "↰ Continued from <parent>" at the top of a chat that was handed over. */
export function ContinuedFrom({
  parent,
  task,
  onOpen,
}: {
  parent: Session;
  /** Started as a task of the parent's split plan rather than as its continuation. */
  task?: boolean;
  onOpen: (session: Session) => void;
}) {
  return (
    <div className={`${line} mb-4`}>
      <span aria-hidden>↰</span>
      <span className="shrink-0">{task ? "Task from the plan in" : "Continued from"}</span>
      <Link
        to={`/s/${parent.id}`}
        onClick={() => onOpen(parent)}
        className="min-w-0 truncate text-ink-2 underline decoration-white/20 underline-offset-2 hover:text-ink"
      >
        {parent.title}
      </Link>
    </div>
  );
}

const chipTone: Record<ChildChip, string> = {
  working: "border-warn/30 text-warn",
  waiting: "border-accent/40 text-accent",
  done: "border-ok/30 text-ok",
  stopped: "border-white/10 text-ink-3",
};

function Chip({ chip }: { chip: ChildChip }) {
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border px-1.5 text-2xs leading-4 ${chipTone[chip]}`}
    >
      {chip === "done" && <Check size={10} aria-hidden />}
      {chipLabel[chip]}
    </span>
  );
}

const fromSession = (child: Session): ChildInfo => ({
  id: child.id,
  title: child.title,
  status: child.status,
  one_line: child.summary ?? "",
});

/**
 * "↳ Continued in <child>" at the end of a chat that was handed over, one per child, with its
 * status and one-line result. The hub also lists children that were archived or deleted.
 */
export function ContinuedIn({
  kids,
  parentId,
  onOpen,
}: {
  kids: Session[];
  parentId: string;
  onOpen: (session: Session) => void;
}) {
  const [listed, setListed] = useState<ChildInfo[]>([]);
  // Status and summary of live children change as they work; refetch for the outcome.
  const key = kids.map((kid) => `${kid.id}:${kid.status}:${kid.summary ?? ""}`).join("|");
  useEffect(() => {
    let live = true;
    api
      .children(parentId)
      .then((reply) => live && setListed(reply.children ?? []))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [parentId, key]);
  const items = new Map<string, ChildInfo>(listed.map((item) => [item.id, item]));
  for (const kid of kids) {
    // Live status beats the fetched one; the outcome and one-liner come from the hub.
    const fetched = items.get(kid.id);
    items.set(kid.id, {
      ...fromSession(kid),
      ...fetched,
      status: kid.status,
      one_line: fetched?.one_line || kid.summary || "",
    });
  }
  if (!items.size) return null;
  return (
    <div className="mt-4 space-y-2">
      {[...items.values()].map((child) => {
        const session = kids.find((kid) => kid.id === child.id);
        const chip = childChip(child);
        return (
          <div key={child.id} className="min-w-0">
            <div className={line}>
              <span aria-hidden>↳</span>
              <span className="shrink-0">Continued in</span>
              {session ? (
                <Link
                  to={`/s/${child.id}`}
                  onClick={() => onOpen(session)}
                  className="min-w-0 truncate text-ink-2 underline decoration-white/20 underline-offset-2 hover:text-ink"
                >
                  {child.title}
                </Link>
              ) : (
                <span className="min-w-0 truncate text-ink-2">
                  {child.title} <span className="text-ink-4">(deleted)</span>
                </span>
              )}
              <Chip chip={chip} />
            </div>
            {child.one_line && (
              <div className="ml-4 mt-0.5 break-words font-sans text-xs text-ink-3">
                {child.one_line}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}
