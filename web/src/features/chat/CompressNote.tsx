import { useState } from "react";
import { Link } from "react-router-dom";
import { ChevronRight, FoldVertical } from "lucide-react";
import Markdown from "@/components/ui/Markdown";
import { cn } from "@/lib/util";

// The hub talks to the agent in plain user messages when it compresses a chat (see
// internal/hub/compress.go: compressAsk and the replacement chat's first prompt). Shown raw they
// read like a wall of instructions, so they render as a short note, with the raw text folded.

export interface CompressSub {
  id: string;
  title: string;
  status: string;
  oneLine: string;
}

export type CompressNoteData =
  | { kind: "ask"; title: string; subs: CompressSub[] }
  | { kind: "replaces"; title: string; count: number; brief: string };

const ASK = /^\[Switchboard\] Compress this chat \("(.*)"\)\. It and the \d+ sub-chat\(s\) below/;
const REPLACES =
  /^This chat replaces "(.*)" and its (\d+) sub-chats, which were compressed into this brief:\n\n([\s\S]*)\n\nDon't start work\./;

const unquote = (s: string) => s.replace(/\\"/g, '"').replace(/\\\\/g, "\\");

export function parseCompressNote(text: string): CompressNoteData | null {
  const ask = ASK.exec(text);
  if (ask) {
    const subs: CompressSub[] = [];
    for (const line of text.split("\n").slice(1)) {
      if (!line.startsWith("- ")) {
        if (subs.length) break;
        continue;
      }
      const [id, title, status, ...rest] = line.slice(2).split(" | ");
      if (!id || !title) continue;
      subs.push({ id, title, status: status ?? "", oneLine: rest.join(" | ") });
    }
    return { kind: "ask", title: unquote(ask[1]), subs };
  }
  const rep = REPLACES.exec(text);
  if (rep) return { kind: "replaces", title: unquote(rep[1]), count: +rep[2], brief: rep[3] };
  return null;
}

const subs = (n: number) => `${n} sub-chat${n === 1 ? "" : "s"}`;

function Raw({ text, label }: { text: string; label: string }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <button
        type="button"
        className="flex items-center gap-1 text-xs text-ink-3 hover:text-ink-2"
        aria-expanded={open}
        onClick={() => setOpen(!open)}
      >
        <ChevronRight size={12} className={cn("transition-transform", open && "rotate-90")} />
        {label}
      </button>
      {open && (
        <div className="mt-1.5 whitespace-pre-wrap break-words font-mono text-xs text-ink-3">
          {text}
        </div>
      )}
    </div>
  );
}

export default function CompressNote({ note, text }: { note: CompressNoteData; text: string }) {
  return (
    <div
      className="flex gap-2.5 rounded-md border border-warn/30 bg-warn/[0.05] px-3 py-2 font-sans"
      data-testid={`compress-note-${note.kind}`}
    >
      <FoldVertical size={14} className="mt-[3px] shrink-0 text-warn" aria-hidden />
      <div className="min-w-0 flex-1 space-y-2">
        {note.kind === "ask" ? (
          <>
            <div className="text-sm text-ink">
              Compressing this chat{note.subs.length ? ` and ${subs(note.subs.length)}` : ""}
              <div className="text-xs text-ink-3">
                Claude reads each one, writes one brief, then a fresh chat takes over.
              </div>
            </div>
            {note.subs.length > 0 && (
              <div>
                {note.subs.map((sub) => (
                  <Link
                    key={sub.id}
                    to={`/s/${sub.id}`}
                    className="flex min-h-[28px] items-baseline gap-2 border-b border-line py-1 text-sm last:border-b-0 hover:text-ink"
                    title={sub.oneLine || undefined}
                  >
                    <span className="shrink-0 text-ink-4">↳</span>
                    <span className="min-w-0 flex-1 truncate text-ink-2">{sub.title}</span>
                    <span className="shrink-0 text-2xs text-ink-4">{sub.status}</span>
                  </Link>
                ))}
              </div>
            )}
            <Raw text={text} label="Instructions sent to Claude" />
          </>
        ) : (
          <>
            <div className="text-sm text-ink">
              Compressed from “{note.title}”{note.count ? ` and ${subs(note.count)}` : ""}
              <div className="text-xs text-ink-3">The old chats are in Deleted for a week.</div>
            </div>
            <div className="border-t border-line pt-2 text-sm">
              <Markdown text={note.brief} />
            </div>
            <Raw text={text} label="Full message sent to Claude" />
          </>
        )}
      </div>
    </div>
  );
}
