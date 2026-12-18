import { useState, type ReactNode } from "react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/lib/util";
import { type BoardIssue } from "@/types/jiraBoard";
import { Tally } from "./Tally";
import { pts } from "./boardFormat";

export function Section({
  title,
  sub,
  list,
  visible,
  children,
}: {
  title: string;
  sub?: ReactNode;
  active?: boolean;
  list: BoardIssue[];
  visible: BoardIssue[];
  children: ReactNode;
}) {
  const [open, setOpen] = useState(true);
  const filtered = visible.length !== list.length;
  return (
    <section className="mb-3 rounded-md bg-[var(--jr-section)]">
      <header className="flex flex-wrap items-center gap-x-2 gap-y-1 px-3 py-2.5">
        <button
          className="flex min-w-0 items-center gap-1.5 text-left"
          aria-expanded={open}
          onClick={() => setOpen(!open)}
        >
          <ChevronDown
            size={16}
            className={cn(
              "shrink-0 text-[var(--jr-muted)] transition-transform",
              !open && "-rotate-90",
            )}
          />
          <span className="text-sm font-semibold text-[var(--jr-strong)]">{title}</span>
        </button>
        {sub}
        <span className="text-xs text-[var(--jr-muted)]">
          (
          {filtered
            ? `${visible.length} of ${list.length} work items visible`
            : `${list.length} work items`}
          )
        </span>
        <span className="flex-1" />
        <Tally list={list} />
      </header>
      {open && (
        <div
          className={
            "jr-rows mx-2 mb-2 overflow-hidden rounded-[3px] border " +
            "border-[var(--jr-line)] bg-[var(--jr-bg)]"
          }
        >
          {children}
          {!visible.length && (
            <p className="px-4 py-3 text-xs text-[var(--jr-muted)]">
              {list.length ? "No work items match these filters" : "Empty"}
            </p>
          )}
        </div>
      )}
      {open && filtered && (
        <div className="px-4 pb-2 text-right text-3xs text-[var(--jr-muted)]">
          {visible.length} of {list.length} work items visible · Estimate: {pts(visible)} of{" "}
          {pts(list)}
        </div>
      )}
    </section>
  );
}
