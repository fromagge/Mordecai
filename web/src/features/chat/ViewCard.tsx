import { Link } from "react-router-dom";
import { AppWindow, ChevronRight } from "lucide-react";
import { ago } from "@/lib/format/time";
import type { SharedMedia } from "@/types/trace";
import { useViewUpdatedAt } from "./viewTrack";

// A view an agent shared (share_media with a view id), as a compact card in the transcript.
// Every version of an id opens the newest one on its own screen (?view=<id>).
export function ViewCard({
  item,
  title,
  sessionId,
}: {
  item: SharedMedia;
  title: string;
  sessionId: string;
}) {
  const updatedAt = useViewUpdatedAt(sessionId, item.view);
  const old = item.latest === false;
  const note = old
    ? `v${item.version} · replaced by a newer version`
    : updatedAt
      ? `v${item.version} · updated ${ago(new Date(updatedAt).toISOString())}`
      : `v${item.version ?? 1}`;
  return (
    <Link
      to={{ search: `?view=${encodeURIComponent(item.view ?? "")}` }}
      className={
        "flex min-h-[40px] w-full max-w-md items-center gap-3 rounded border " +
        "border-line-strong bg-black/20 px-3 py-2 hover:border-white/25 " +
        (old ? "opacity-60" : "")
      }
    >
      <AppWindow size={18} className="shrink-0 text-ink-2" aria-hidden />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm text-ink">{title}</span>
        <span className="block truncate text-2xs text-ink-3">{note}</span>
      </span>
      {!old && updatedAt && <span className="shrink-0 text-2xs text-warn">Updated</span>}
      <ChevronRight size={16} className="shrink-0 text-ink-3" aria-hidden />
    </Link>
  );
}
