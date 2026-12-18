import { useCallback, useState } from "react";
import { ChevronDown, Loader2 } from "lucide-react";
import { api } from "@/api/client";
import type { JiraTransition } from "@/types";
import { toast } from "@/components/ui/Dialogs";
import { statusCategory } from "@/features/jira";
import { type BoardIssue } from "@/types/jiraBoard";
import { useOutside } from "./useOutside";
import { cat } from "./boardFormat";

export function StatusMenu({
  item,
  nodeId,
  onMoved,
}: {
  item: BoardIssue;
  nodeId: string;
  onMoved: (jiraTransition: JiraTransition) => void;
}) {
  const [open, setOpen] = useState(false);
  const [transitions, setTransitions] = useState<JiraTransition[] | null>(null);
  const [busy, setBusy] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  const ref = useOutside(open, close);
  const toggle = () => {
    if (open) return setOpen(false);
    setOpen(true);
    setTransitions(null);
    api
      .rpc<{ transitions: JiraTransition[] }>(nodeId, "jira.transitions", { key: item.issue.key })
      .then((data) => setTransitions(data.transitions))
      .catch((value) => {
        setOpen(false);
        toast(String(value?.message ?? value), "error");
      });
  };
  const pick = async (jiraTransition: JiraTransition) => {
    setBusy(true);
    try {
      await api.rpc(nodeId, "jira.transition", { key: item.issue.key, id: jiraTransition.id });
      onMoved(jiraTransition);
      setOpen(false);
    } catch (error: any) {
      toast(String(error?.message ?? error), "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div ref={ref} className="relative" onClick={(event) => event.stopPropagation()}>
      <button
        className="jr-status max-w-[7.5rem]"
        data-cat={cat(item)}
        aria-label={`Status: ${item.issue.status}`}
        aria-expanded={open}
        onClick={toggle}
        disabled={busy}
      >
        <span className="truncate">{item.issue.status}</span>
        {busy ? (
          <Loader2 size={12} className="animate-spin" />
        ) : (
          <ChevronDown size={13} className="shrink-0" />
        )}
      </button>
      {open && (
        <div className="absolute right-0 top-full z-40 mt-1 w-56 jr-pop">
          {!transitions ? (
            <div className="flex items-center gap-2 p-2 text-xs text-[var(--jr-muted)]">
              <Loader2 size={12} className="animate-spin" />
              Loading…
            </div>
          ) : !transitions.length ? (
            <p className="p-2 text-xs text-[var(--jr-muted)]">No transitions available</p>
          ) : (
            transitions.map((transition) => (
              <button key={transition.id} className="jr-option" onClick={() => pick(transition)}>
                <span
                  className="jr-status pointer-events-none h-5"
                  data-cat={statusCategory(undefined, transition.to?.name ?? transition.name)}
                >
                  {transition.to?.name ?? transition.name}
                </span>
                {transition.name !== transition.to?.name && (
                  <span className="truncate text-3xs text-[var(--jr-muted)]">
                    {transition.name}
                  </span>
                )}
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}
