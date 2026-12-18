import { IssueKey, IssueTypeIcon } from "./index";
import { useEffect, useMemo, useState } from "react";
import { Loader2, Tag, X } from "lucide-react";
import { api } from "@/api/client";
import type { JiraIssueSummary } from "@/types";
import { TICKET_RE } from "@/lib/actions/actionHelpers";
import { cn } from "@/lib/util";
import { useStore } from "@/store/storeContext";
import { TicketStatus } from "@/components/ui/status";

export function TicketPicker({
  projectId,
  nodeId,
  jira,
  value,
  onChange,
}: {
  projectId: string;
  nodeId?: string;
  jira: boolean;
  value: string[];
  onChange: (items: string[]) => void;
}) {
  const { ticketsOf } = useStore();
  const [text, setQ] = useState("");
  const [open, setOpen] = useState(false);
  const [sel, setSel] = useState(0);
  const [remote, setRemote] = useState<JiraIssueSummary[]>([]);
  const [searching, setSearching] = useState(false);
  const known = useMemo(() => [...ticketsOf(projectId).values()], [ticketsOf, projectId]);
  const term = text.trim();
  const local = known
    .filter(
      (ticket) =>
        !value.includes(ticket.key) &&
        (!term || `${ticket.key} ${ticket.summary}`.toLowerCase().includes(term.toLowerCase())),
    )
    .slice(0, 6);
  useEffect(() => {
    setRemote([]);
    if (!jira || !nodeId || term.length < 2) {
      setSearching(false);
      return;
    }
    setSearching(true);
    let stale = false;
    const key = term.toUpperCase();
    const jql = TICKET_RE.test(key)
      ? `key = ${key}`
      : `text ~ "${term.replace(/["\\]/g, "")}*" ORDER BY updated DESC`;
    const setTimeoutItem = window.setTimeout(() => {
      api
        .rpc<{ issues: JiraIssueSummary[] }>(nodeId, "jira.search", { jql, max: 8 })
        .then((data) => {
          if (!stale)
            setRemote(
              (data?.issues ?? []).filter(
                (i) => !value.includes(i.key) && !local.some((ticket) => ticket.key === i.key),
              ),
            );
        })
        .catch(() => {})
        .finally(() => {
          if (!stale) setSearching(false);
        });
    }, 300);
    return () => {
      stale = true;
      window.clearTimeout(setTimeoutItem);
    };
  }, [term, jira, nodeId]);
  const options = [
    ...local.map((ticket) => ({
      key: ticket.key,
      summary: ticket.summary,
      status: ticket.status,
      type: undefined as string | undefined,
      src: "known" as const,
    })),
    ...remote.map((i) => ({
      key: i.key,
      summary: i.summary,
      status: i.status,
      type: i.type,
      src: "jira" as const,
    })),
  ];
  const typed = term.toUpperCase();
  const canAddTyped =
    TICKET_RE.test(typed) &&
    !value.includes(typed) &&
    !options.some((option) => option.key === typed);
  const add = (text: string) => {
    onChange([...value, text]);
    setQ("");
    setSel(0);
  };
  return (
    <div className="relative">
      <div
        className={
          "flex min-h-[2.125rem] flex-wrap items-center gap-1 " +
          "rounded-md border border-white/[0.12] bg-black/20 " +
          "px-1.5 py-1 focus-within:border-accent/60 " +
          "focus-within:ring-2 focus-within:ring-accent/15"
        }
      >
        {value.map((text, i) => (
          <span
            key={text}
            className={cn(
              "chip border",
              i === 0
                ? "border-accent/30 bg-accent/10 text-accent-hover"
                : "border-white/10 text-ink-2",
            )}
          >
            <IssueKey issueKey={text} projectId={projectId} />
            <button
              type="button"
              aria-label={`Remove ${text}`}
              className="text-ink-3 hover:text-white"
              onClick={() => onChange(value.filter((textItem) => textItem !== text))}
            >
              <X size={10} />
            </button>
          </span>
        ))}
        <input
          value={text}
          aria-label="Ticket"
          placeholder={
            value.length ? "" : jira ? "Search tickets or Jira…" : "Ticket key, e.g. MP-724"
          }
          onChange={(event) => {
            setQ(event.target.value);
            setOpen(true);
            setSel(0);
          }}
          onFocus={() => setOpen(true)}
          onBlur={() => window.setTimeout(() => setOpen(false), 120)}
          onKeyDown={(event) => {
            const count = options.length + (canAddTyped ? 1 : 0);
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setSel((countItem) => Math.min(countItem + 1, count - 1));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setSel((count) => Math.max(count - 1, 0));
            } else if (event.key === "Enter" && open && count) {
              event.preventDefault();
              event.stopPropagation();
              if (canAddTyped && sel === options.length) add(typed);
              else if (options[sel]) add(options[sel].key);
            } else if (event.key === "Backspace" && !text && value.length)
              onChange(value.slice(0, -1));
          }}
          className="h-6 min-w-[7.5rem] flex-1 bg-transparent px-1 text-sm outline-none"
        />
        {searching && <Loader2 size={12} className="mr-1 animate-spin text-ink-3" />}
      </div>
      {open && (options.length > 0 || canAddTyped) && (
        <div
          className={
            "absolute inset-x-0 top-full z-10 mt-1 max-h-56 " +
            "overflow-y-auto rounded-lg border border-white/10 " +
            "bg-overlay p-1 shadow-pop animate-pop-in"
          }
        >
          {options.map((option, i) => (
            <button
              type="button"
              key={option.key}
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setSel(i)}
              onClick={() => add(option.key)}
              className={cn(
                "flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm",
                sel === i ? "bg-white/[0.08] text-white" : "text-ink-2",
              )}
            >
              <IssueTypeIcon type={option.type} projectId={projectId} issueKey={option.key} />
              <span className="shrink-0 font-mono text-xs">{option.key}</span>
              <span className="min-w-0 flex-1 truncate text-xs text-ink-3">{option.summary}</span>
              <TicketStatus status={option.status} />
            </button>
          ))}
          {canAddTyped && (
            <button
              type="button"
              onMouseDown={(event) => event.preventDefault()}
              onMouseEnter={() => setSel(options.length)}
              onClick={() => add(typed)}
              className={cn(
                "flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm",
                sel === options.length ? "bg-white/[0.08] text-white" : "text-ink-2",
              )}
            >
              <Tag size={11} className="shrink-0 text-ink-3" />
              Use <span className="font-mono text-xs">{typed}</span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export const CLAUDE_MODELS = ["sonnet", "opus", "haiku"];
export const COPILOT_MODELS = [
  "auto",
  "claude-sonnet-5.5",
  "claude-opus-5.5",
  "claude-haiku-5.5",
  "claude-fable-5.1",
  "gpt-6.1-sol",
  "gpt-5.6-sol",
  "gpt-5.5",
  "gemini-4-argon",
  "grok-4.7",
];
export const CODEX_MODELS = ["gpt-6.1-sol", "gpt-5.6-sol", "gpt-5.5"];
