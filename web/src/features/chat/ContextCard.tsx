import { useState } from "react";
import { ChevronRight, Download, GitBranch, Loader2, Mail } from "lucide-react";
import { cn } from "@/lib/util";
import Markdown from "@/components/ui/Markdown";
import { type Block, type ContextNote } from "@/types/trace";

export function ContextCard({ notes, injecting }: { notes: ContextNote[]; injecting?: number }) {
  const [open, setOpen] = useState(false);
  const count = injecting ?? notes.length;
  const label = `${count} note${count === 1 ? "" : "s"} from other tabs`;
  if (injecting)
    return (
      <div
        className="flex items-center gap-2 px-1.5 text-2xs text-ink-3 motion-safe:animate-fade-in"
        role="status"
      >
        <span className="flex w-[13px] shrink-0 items-center justify-center">
          <Loader2 size={10} className="motion-safe:animate-spin" />
        </span>
        <Mail size={12} className="shrink-0" />
        <span className="shrink-0">Injecting context…</span>
        <span className="min-w-0 truncate text-ink-4">{label}</span>
      </div>
    );
  return (
    <div className="text-ink-3 motion-safe:animate-slide-up">
      <button
        className="flex w-full min-w-0 items-center gap-2 px-1.5 text-left text-2xs hover:text-ink-2"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
      >
        <span className="flex w-[13px] shrink-0 items-center justify-center">
          <ChevronRight
            size={10}
            className={cn("motion-safe:transition-transform", open && "rotate-90")}
          />
        </span>
        <Mail size={12} className="shrink-0" />
        <span className="shrink-0">Injected context</span>
        <span className="min-w-0 truncate text-ink-4">{label}</span>
      </button>
      <div
        className={cn(
          "grid motion-safe:transition-[grid-template-rows] motion-safe:duration-200",
          open ? "grid-rows-[1fr]" : "grid-rows-[0fr]",
        )}
      >
        <div className="min-h-0 overflow-hidden" aria-hidden={!open}>
          <div className="ml-[1.1rem] mt-1 space-y-2 border-l border-line pl-2.5">
            {notes.map((note, i) => (
              <div key={note.id ?? i}>
                <div className="mb-0.5 text-2xs text-ink-3">
                  From <span className="text-ink-2">{note.author_title || "Another chat"}</span>
                </div>
                <Markdown variant="transcript" text={note.body_md} />
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}
export function ImportedDivider({ data: data }: { data: Extract<Block, { kind: "imported" }> }) {
  const when = data.timestamp ? new Date(data.timestamp) : undefined;
  return (
    <div className="flex items-center gap-3 py-1 text-2xs text-ink-3" role="separator">
      <span className="h-px flex-1 bg-gradient-to-r from-transparent to-white/10" />
      <span className="flex min-w-0 items-center gap-1.5">
        <Download size={11} className="shrink-0" />
        Imported from CLI history
        {data.cwd && (
          <>
            <span className="text-ink-4">·</span>
            <span className="truncate" title={data.cwd}>
              {data.cwd.split("/").slice(-2).join("/")}
            </span>
          </>
        )}
        {data.branch && (
          <>
            <span className="text-ink-4">·</span>
            <GitBranch size={10} className="shrink-0" />
            <span className="truncate">{data.branch}</span>
          </>
        )}
        {when && !Number.isNaN(when.getTime()) && (
          <>
            <span className="text-ink-4">·</span>
            <span className="shrink-0">
              {when.toLocaleDateString(undefined, {
                month: "short",
                day: "numeric",
                year: "numeric",
              })}
            </span>
          </>
        )}
      </span>
      <span className="h-px flex-1 bg-gradient-to-l from-transparent to-white/10" />
    </div>
  );
}
