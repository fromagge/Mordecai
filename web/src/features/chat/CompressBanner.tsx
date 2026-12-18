import { FoldVertical, Loader2 } from "lucide-react";
import { plural } from "@/lib/actions/actionHelpers";

/** Above the composer while a compress is under way: waiting for busy chats, or writing the brief. */
export function CompressBanner({
  state,
  busy,
  onCancel,
}: {
  state: "queued" | "asked";
  /** Chats of the tree still running; only known while queued. */
  busy: number;
  onCancel: () => void;
}) {
  const queued = state === "queued";
  return (
    <div className="shrink-0 px-3 pb-1.5 md:px-5" data-testid="compress-banner">
      <div
        role="status"
        className={
          "mx-auto flex min-h-10 w-full max-w-[57.5rem] items-center gap-2 rounded-md " +
          "border border-warn/25 bg-warn/[0.07] pl-3 pr-1 font-sans text-xs text-warn"
        }
      >
        {queued ? (
          <FoldVertical size={12} className="shrink-0" />
        ) : (
          <Loader2 size={12} className="shrink-0 animate-spin" />
        )}
        <span className="min-w-0 flex-1 truncate font-medium">
          {queued
            ? busy > 0
              ? `Compress queued, waiting for ${plural(busy, "busy chat")}`
              : "Compress queued"
            : "Compressing…"}
        </span>
        <button
          className="flex h-7 shrink-0 items-center rounded-md px-2 font-medium hover:bg-warn/15"
          onClick={onCancel}
        >
          Cancel
        </button>
      </div>
    </div>
  );
}
