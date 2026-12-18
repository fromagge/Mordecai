import { useEffect, useState } from "react";
import { AlertTriangle, Download, Loader2, PauseCircle, Sparkles } from "lucide-react";
import type { Job } from "@/types";
import { memoryJobVisible } from "./memory";
import { cn } from "@/lib/util";
import { resumes } from "@/lib/format/time";
import { ProgressBar } from "@/components/ui/indicators";
import { agentLabel } from "@/lib/format/agent";

export function MemoryJob({ job }: { job: Job }) {
  const [now, setNow] = useState(Date.now());
  const [observedFinished] = useState(Date.now());
  useEffect(() => {
    const setIntervalItem = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(setIntervalItem);
  }, []);
  const seconds = Math.max(0, Math.ceil((Date.parse(job.retry_at ?? "") - now) / 1000));
  if (!memoryJobVisible(job, now, observedFinished)) return null;
  const imp = job.kind === "memory_import";
  const name =
    job.status === "done"
      ? imp
        ? "Imported CLI memory"
        : "Generated memory"
      : imp
        ? "Importing CLI memory"
        : "Generating memory";
  const paused = job.status === "paused",
    failed = job.status === "error",
    running = job.status === "running";
  const Icon = paused
    ? PauseCircle
    : failed
      ? AlertTriangle
      : running
        ? Loader2
        : imp
          ? Download
          : Sparkles;
  const detail = paused
    ? `${agentLabel(job.agent ?? "")} paused · resumes ${resumes(job.retry_at, seconds)}`
    : job.error || job.message || (job.status === "done" ? "Done" : "");
  return (
    <div role="status" className="rounded-lg border border-line bg-panel px-3 py-2">
      <div className="flex items-center gap-2 text-xs">
        <Icon
          size={13}
          className={cn(
            "shrink-0",
            paused
              ? "text-warn"
              : failed
                ? "text-err"
                : running
                  ? "animate-spin text-accent"
                  : "text-ok",
          )}
        />
        <span className="shrink-0 font-medium text-ink">{name}</span>
        <span className="min-w-0 flex-1 truncate text-ink-3" title={detail}>
          {detail}
        </span>
        {job.total > 0 && (
          <span className="shrink-0 font-mono text-3xs text-ink-3">
            {job.done}/{job.total}
          </span>
        )}
      </div>
      {(running || paused) && (
        <ProgressBar
          label="Progress"
          done={job.done}
          total={job.total}
          tone={paused ? "bg-warn/60" : "bg-accent"}
          className="mt-2"
        />
      )}
      {paused && job.message && <p className="mt-1.5 text-2xs text-ink-3">{job.message}</p>}
    </div>
  );
}
