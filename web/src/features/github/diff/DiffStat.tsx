import { File as FileIcon, FileMinus2, FilePlus2, FileSymlink } from "lucide-react";
import { cn } from "@/lib/util";

export function DiffStat({
  add,
  del,
  boxes = true,
}: {
  add: number;
  del: number;
  boxes?: boolean;
}) {
  const total = add + del;
  const green = total ? Math.round((add / total) * 5) : 0,
    red = total ? Math.min(5 - green, Math.ceil((del / total) * 5)) : 0;
  return (
    <span className="inline-flex items-center gap-1.5 font-mono text-2xs">
      <span className="text-[var(--gh-open)]">+{add}</span>
      <span className="text-[var(--gh-closed)]">−{del}</span>
      {boxes && (
        <span className="flex gap-px">
          {[...Array(5)].map((_, i) => (
            <span
              key={i}
              className={cn(
                "h-2 w-2 rounded-[1px]",
                i < green
                  ? "bg-[var(--gh-open)]"
                  : i < green + red
                    ? "bg-[var(--gh-closed)]"
                    : "bg-[#656c7633]",
              )}
            />
          ))}
        </span>
      )}
    </span>
  );
}
export const StatusIcon = ({ status }: { status: string }) =>
  status === "added" ? (
    <FilePlus2 size={14} className="shrink-0 text-[var(--gh-open)]" />
  ) : status === "removed" ? (
    <FileMinus2 size={14} className="shrink-0 text-[var(--gh-closed)]" />
  ) : status === "renamed" ? (
    <FileSymlink size={14} className="shrink-0 text-[var(--gh-muted)]" />
  ) : (
    <FileIcon size={16} className="shrink-0 text-[var(--gh-muted)]" />
  );
