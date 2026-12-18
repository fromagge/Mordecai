import { Loader2, Split, X } from "lucide-react";
import { formatTokens } from "@/lib/longChat";

const WHY = "Long chats cost more and get less sharp.";

/** Above the composer: this chat is long; offer to carry on in a fresh one. One compact row. */
export function LongChatBanner({
  tokens,
  working,
  onContinue,
  onDismiss,
}: {
  tokens: number;
  /** The handoff turn is running. */
  working: boolean;
  onContinue: () => void;
  onDismiss: () => void;
}) {
  return (
    <div className="shrink-0 px-3 pb-1.5 md:px-5">
      <div
        role="status"
        title={WHY}
        className={
          "mx-auto flex min-h-10 w-full max-w-[57.5rem] items-center gap-2 rounded-md " +
          "border border-warn/25 bg-warn/[0.07] pl-3 pr-1 font-sans text-xs text-warn"
        }
      >
        <span className="min-w-0 flex-1 truncate">
          <span className="font-medium">Long chat · {formatTokens(tokens)}</span>
          <span className="hidden text-warn/70 sm:inline"> tokens</span>
        </span>
        {/* The touch rule makes buttons 40px tall; the pill inside stays small, the tap area does not. */}
        <button
          className="group flex shrink-0 items-center text-warn disabled:opacity-80"
          disabled={working}
          onClick={onContinue}
        >
          <span className="flex h-7 items-center gap-1.5 rounded-md bg-warn/15 px-2 font-medium group-hover:bg-warn/25">
            {working ? <Loader2 size={12} className="animate-spin" /> : <Split size={12} />}
            {working ? (
              "Writing handoff…"
            ) : (
              <>
                <span className="sm:hidden">Fresh chat</span>
                <span className="hidden sm:inline">Continue in fresh chat</span>
              </>
            )}
          </span>
        </button>
        {!working && (
          <button
            aria-label="Dismiss"
            title="Dismiss until this chat grows by another 100k"
            className="icon-btn h-[30px] w-[30px] shrink-0 text-warn/70 hover:text-warn"
            onClick={onDismiss}
          >
            <X size={14} />
          </button>
        )}
      </div>
    </div>
  );
}
