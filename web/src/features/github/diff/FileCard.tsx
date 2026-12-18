import { useMemo } from "react";
import { ChevronDown, ChevronRight, Copy, ExternalLink, MessageSquare } from "lucide-react";
import { cn } from "@/lib/util";
import { toast } from "@/components/ui/Dialogs";
import { type PrFile, type DiffThread, langOf, parsePatch, type Line, paint } from "./diffParse";
import { DiffStat } from "./DiffStat";
import { ThreadBox } from "./ThreadBox";

export function FileCard({
  prFile: prFile,
  threads,
  blob,
  viewed,
  onViewed,
  open,
  onOpen,
}: {
  prFile: PrFile;
  threads: DiffThread[];
  blob: string;
  viewed: boolean;
  onViewed: (flag: boolean) => void;
  open: boolean;
  onOpen: (flag: boolean) => void;
}) {
  const lang = langOf(prFile.path);
  const lines = useMemo(
    () => (open && prFile.patch ? parsePatch(prFile.patch) : []),
    [open, prFile.patch],
  );
  const at = useMemo(() => {
    const lookup = new Map<number, DiffThread[]>();
    threads.forEach((thread) => {
      if (thread.line != null)
        lookup.set(thread.line, [...(lookup.get(thread.line) ?? []), thread]);
    });
    return lookup;
  }, [threads]);
  const placed = new Set(
    lines
      .filter((line) => line.kind !== "del" && line.new != null && at.has(line.new))
      .map((line) => line.new!),
  );
  const loose = threads.filter((thread) => thread.line == null || !placed.has(thread.line));
  return (
    <section id={`diff-${prFile.path}`} data-file={prFile.path} className="gh-box mb-4 scroll-mt-2">
      <header
        className={
          "sticky top-0 z-10 flex min-w-0 items-center gap-2 border-b border-[var(--gh-border)] " +
          "bg-[var(--gh-subtle)] px-2 py-1.5"
        }
      >
        <button
          className={
            "flex h-7 w-7 shrink-0 items-center justify-center rounded-md " +
            "text-[var(--gh-muted)] hover:bg-white/[0.06]"
          }
          aria-label={open ? `Collapse ${prFile.path}` : `Expand ${prFile.path}`}
          aria-expanded={open}
          onClick={() => onOpen(!open)}
        >
          {open ? <ChevronDown size={16} /> : <ChevronRight size={16} />}
        </button>
        <span
          className="gh-mono min-w-0 truncate text-xs leading-[1.125rem] text-[var(--gh-fg)]"
          title={prFile.path}
        >
          {prFile.previous_path ? (
            <>
              <span className="text-[var(--gh-muted)]">{prFile.previous_path} → </span>
              {prFile.path}
            </>
          ) : (
            prFile.path
          )}
        </span>
        <button
          className="shrink-0 text-[var(--gh-muted)] hover:text-[var(--gh-fg)]"
          aria-label="Copy file path"
          title="Copy file path"
          onClick={() =>
            navigator.clipboard.writeText(prFile.path).then(() => toast("Path copied", "ok"))
          }
        >
          <Copy size={13} />
        </button>
        <DiffStat add={prFile.additions} del={prFile.deletions} />
        {threads.length > 0 && (
          <span
            className="flex shrink-0 items-center gap-1 text-3xs text-[var(--gh-muted)]"
            title="Review comments"
          >
            <MessageSquare size={12} />
            {threads.length}
          </span>
        )}
        <span className="flex-1" />
        <label
          className={cn(
            "flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-md border px-2 text-3xs",
            viewed
              ? "border-[#1f6feb] bg-[#1f6feb26] text-[var(--gh-fg)]"
              : "border-[var(--gh-border)] text-[var(--gh-muted)]",
          )}
        >
          <input
            type="checkbox"
            className="accent-[#4493f8]"
            checked={viewed}
            onChange={(event) => onViewed(event.target.checked)}
          />
          Viewed
        </label>
        <a
          className={
            "flex h-7 w-7 shrink-0 items-center justify-center rounded-md " +
            "text-[var(--gh-muted)] hover:bg-white/[0.06] hover:text-[var(--gh-fg)]"
          }
          href={blob}
          target="_blank"
          rel="noreferrer"
          aria-label={`View ${prFile.path} on GitHub`}
          title="View file on GitHub"
        >
          <ExternalLink size={13} />
        </a>
      </header>
      {open &&
        (prFile.patch ? (
          <div className="overflow-x-auto">
            {loose.length > 0 && (
              <div className="border-b border-[var(--gh-border)] px-3 py-1">
                {loose.map((diffThreadItem) => (
                  <ThreadBox key={diffThreadItem.id} diffThread={diffThreadItem} />
                ))}
              </div>
            )}
            <table className="gh-diff">
              <tbody>
                {lines.map((line, i) => (
                  <FragmentRow
                    key={i}
                    line={line}
                    lang={lang}
                    threads={line.kind !== "del" && line.new != null ? at.get(line.new) : undefined}
                  />
                ))}
              </tbody>
            </table>
          </div>
        ) : (
          <p className="px-4 py-6 text-center text-xs text-[var(--gh-muted)]">
            {prFile.omitted
              ? "Large diffs are not rendered here."
              : prFile.status === "removed"
                ? "This file was deleted."
                : "Binary file or no textual changes."}{" "}
            <a className="gh-link" href={blob} target="_blank" rel="noreferrer">
              View on GitHub
            </a>
          </p>
        ))}
    </section>
  );
}
function FragmentRow({
  line: line,
  lang,
  threads,
}: {
  line: Line;
  lang?: string;
  threads?: DiffThread[];
}) {
  if (line.kind === "hunk")
    return (
      <tr className="hunk">
        <td className="num" colSpan={2} />
        <td className="code" data-sign="">
          {line.text}
        </td>
      </tr>
    );
  return (
    <>
      <tr className={line.kind}>
        <td className="num">{line.old ?? ""}</td>
        <td className="num">{line.new ?? ""}</td>
        <td
          className="code"
          data-sign={line.kind === "add" ? "+" : line.kind === "del" ? "-" : " "}
        >
          <span dangerouslySetInnerHTML={{ __html: paint(line.text, lang) || " " }} />
        </td>
      </tr>
      {threads?.map((thread) => (
        <tr key={thread.id}>
          <td colSpan={3} className="bg-[var(--gh-subtle)] px-3 py-1">
            {<ThreadBox diffThread={thread} />}
          </td>
        </tr>
      ))}
    </>
  );
}
