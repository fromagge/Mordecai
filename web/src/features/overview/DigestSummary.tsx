import { useMemo, useState } from "react";
import { ChevronDown } from "lucide-react";
import { summarizeDigest } from "./digest";
import { cn } from "@/lib/util";
import Markdown from "@/components/ui/Markdown";

export function DigestSummary({ md, className }: { md: string; className?: string }) {
  const { summary, truncated } = useMemo(() => summarizeDigest(md), [md]);
  const [full, setFull] = useState(false);
  return (
    <div className={cn("min-w-0", className)} data-testid="digest">
      {full || !truncated ? (
        <Markdown text={md} />
      ) : (
        <div className="line-clamp-4">
          <Markdown text={summary} />
        </div>
      )}
      {truncated && (
        <button
          type="button"
          aria-expanded={full}
          className="btn btn-ghost btn-sm -ml-2 mt-1.5 text-ink-2"
          onClick={() => setFull(!full)}
        >
          <ChevronDown size={12} className={cn("transition-transform", full && "rotate-180")} />
          {full ? "Show less" : "Show full write-up"}
        </button>
      )}
    </div>
  );
}
