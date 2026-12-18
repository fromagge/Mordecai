import { useEffect, useRef, useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import type { AppState } from "@/types";
import { cn } from "@/lib/util";
import { CLAUDE_MODELS, CODEX_MODELS, COPILOT_MODELS } from "@/features/jira/TicketPicker";

export type AgentKind = "claude" | "copilot" | "codex";
export function agentKind(
  state: Pick<AppState, "nodes">,
  nodeId: string | undefined,
  agent: string | undefined,
): AgentKind {
  const agentInfo = state.nodes
    .find((node) => node.id === nodeId)
    ?.agents?.find((agentItem) => agentItem.name === agent);
  return (
    agentInfo?.kind ??
    (agent?.toLowerCase().includes("copilot")
      ? "copilot"
      : agent?.toLowerCase().includes("codex")
        ? "codex"
        : "claude")
  );
}

/** A model id for display: "opus" -> "Opus", "claude-opus-5.5" -> "Opus 5.5". */
export function modelLabel(name: string): string {
  const cap = (word: string) => word[0]!.toUpperCase() + word.slice(1).toLowerCase();
  const family = /^(?:claude-)?(opus|sonnet|haiku|fable)(?:-(.+))?$/i.exec(name);
  if (family)
    return cap(family[1]!) + (family[2] ? ` ${family[2].replace(/(\d)-(\d)/g, "$1.$2")}` : "");
  return name.replace(/\b(opus|sonnet|haiku|fable)\b/gi, cap);
}

export function ModelSelect({
  value,
  onChange,
  kind,
  fallback,
  up,
  className,
  quiet,
}: {
  value: string;
  onChange: (text: string) => void;
  kind: AgentKind;
  fallback?: string;
  up?: boolean;
  className?: string;
  /** Plain text that lines up with property-grid values instead of a pill. */
  quiet?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [custom, setCustom] = useState("");
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const down = (value: MouseEvent | TouchEvent) => {
      if (!root.current?.contains(value.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", down);
    document.addEventListener("touchstart", down);
    window.addEventListener("keydown", key, true);
    return () => {
      document.removeEventListener("mousedown", down);
      document.removeEventListener("touchstart", down);
      window.removeEventListener("keydown", key, true);
    };
  }, [open]);
  const list =
    kind === "copilot" ? COPILOT_MODELS : kind === "codex" ? CODEX_MODELS : CLAUDE_MODELS;
  const shown = value || fallback || "default";
  const pick = (text: string) => {
    setOpen(false);
    setCustom("");
    if (text !== value) onChange(text);
  };
  const options = [
    ...(fallback && !list.includes(fallback) ? [fallback] : []),
    ...list,
    ...(value && value !== fallback && !list.includes(value) ? [value] : []),
  ];
  return (
    <div ref={root} className={cn("relative", className)}>
      <button
        type="button"
        aria-label={`Model: ${modelLabel(shown)}`}
        aria-haspopup="listbox"
        aria-expanded={open}
        title="Model (applies from the next turn)"
        className={
          quiet
            ? "flex h-7 max-w-[11rem] items-center gap-1 !min-h-0 !min-w-0 rounded-md " +
              "px-1 text-xs text-ink-2 transition-colors hover:bg-white/[0.06] hover:text-ink"
            : "flex h-[1.875rem] max-w-[11rem] items-center gap-1 !min-h-0 !min-w-0 " +
              "rounded-full bg-white/[0.06] pl-3 pr-2 text-xs font-medium text-ink-2 " +
              "transition-colors hover:bg-white/[0.1] hover:text-ink"
        }
        onClick={() => setOpen(!open)}
      >
        <span className="truncate">{modelLabel(shown)}</span>
        <ChevronDown size={13} className="shrink-0 opacity-60" />
      </button>
      {open && (
        <div
          role="listbox"
          aria-label="Models"
          className={cn(
            "absolute left-0 z-40 w-60 rounded-lg border border-line-strong bg-overlay p-1 " +
              "shadow-pop animate-pop-in",
            up ? "bottom-full mb-1" : "top-full mt-1",
          )}
        >
          <div className="max-h-64 overflow-y-auto">
            {options.map((option) => {
              const sel = (value || fallback || "") === option;
              return (
                <button
                  type="button"
                  role="option"
                  aria-selected={sel}
                  key={option}
                  onClick={() => pick(option === fallback ? "" : option)}
                  className={cn(
                    "flex w-full items-center gap-2 rounded px-2 py-1.5 text-left " +
                      "font-mono text-xs",
                    sel ? "bg-white/[0.07] text-white" : "text-ink-2 hover:bg-white/[0.05]",
                  )}
                >
                  <span className="min-w-0 flex-1 truncate">{modelLabel(option)}</span>
                  {option === fallback && (
                    <span className="font-sans text-3xs text-ink-4">Project default</span>
                  )}
                  {sel && <Check size={12} className="shrink-0 text-accent" />}
                </button>
              );
            })}
          </div>
          <form
            className="mt-1 border-t border-line p-1 pt-1.5"
            onSubmit={(event) => {
              event.preventDefault();
              if (custom.trim()) pick(custom.trim());
            }}
          >
            <input
              value={custom}
              onChange={(event) => setCustom(event.target.value)}
              placeholder="Other model id…"
              aria-label="Other model"
              className="input model-other h-7 py-0 text-xs placeholder:text-ink-4"
            />
          </form>
        </div>
      )}
    </div>
  );
}
