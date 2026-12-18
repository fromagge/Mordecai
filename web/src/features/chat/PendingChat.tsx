import { useMemo } from "react";
import { Loader2, RotateCcw, X } from "lucide-react";
import { api } from "@/api/client";
import { toast } from "@/components/ui/Dialogs";
import { deleteSessions } from "@/lib/actions/sessionActions";
import { useStore } from "@/store/storeContext";
import type { Session } from "@/types";
import { isFailed, pendingLabel } from "./pending";
import { type VoiceDraft, VoiceNoteRow } from "./VoiceNote";

const FLAT_PEAKS = Array.from({ length: 32 }, () => 0.3);

/**
 * What the chat shows before its agent has started. A voice note that is still being transcribed
 * is the playable voice row with its status line ("Transcribing… (2nd in queue)"); once its words
 * are in (or when the chat was typed) the text shows with a small muted "Routing…". A failure
 * shows its capitalized error with Retry.
 */
export function PendingChat({ session }: { session: Session }) {
  const store = useStore();
  const pending = session.pending;
  const label = pendingLabel(session, store.state.gpu);
  const failed = isFailed(session);
  const retry = () =>
    api.retrySession(session.id).catch((error: Error) => toast(error.message, "error"));
  const voice = pending?.kind === "transcribe" && !!pending.audio_id;
  const draft: VoiceDraft | null = useMemo(
    () =>
      voice
        ? {
            id: session.id,
            blob: new Blob(),
            url: `/api/images/${pending!.audio_id}`,
            peaks: pending!.peaks?.length ? pending!.peaks : FLAT_PEAKS,
            duration: pending!.duration ?? 0,
            typed: pending!.typed ?? "",
            error: failed ? label : undefined,
          }
        : null,
    [voice, session.id, pending?.audio_id, pending?.peaks, pending?.duration, failed, label],
  );
  if (!pending) return null;
  if (draft)
    return (
      <>
        {draft.typed && (
          <div className="mt-3 whitespace-pre-wrap break-words text-sm text-ink-2">
            {draft.typed}
          </div>
        )}
        <VoiceNoteRow
          draft={draft}
          status={label}
          hubError
          onRetry={retry}
          onRevealed={() => {}}
          onDismiss={() => void deleteSessions(store, [session.id])}
        />
      </>
    );
  return (
    <div
      data-testid="pending-chat"
      className="mt-3 flex gap-2.5 rounded-md border border-line bg-white/[0.035] px-3 py-2 text-ink"
    >
      <span aria-hidden className="shrink-0 select-none text-ink-4">
        ›
      </span>
      <div className="min-w-0 flex-1">
        {pending.typed && (
          <div className="whitespace-pre-wrap break-words text-sm leading-relaxed">
            {pending.typed}
          </div>
        )}
        {failed ? (
          <div className="mt-1.5 flex items-center gap-2 text-2xs text-warn">
            <span className="min-w-0 flex-1 truncate">{label}</span>
            <button
              type="button"
              onClick={retry}
              className="flex items-center gap-1 text-ink-2 hover:text-ink"
            >
              <RotateCcw size={11} />
              Retry
            </button>
            <button
              type="button"
              aria-label="Discard chat"
              onClick={() => void deleteSessions(store, [session.id])}
              className="text-ink-3 hover:text-ink"
            >
              <X size={12} />
            </button>
          </div>
        ) : (
          <div className="mt-1 flex items-center gap-1.5 text-2xs text-ink-3">
            <Loader2 size={11} className="animate-spin" />
            {label}
          </div>
        )}
      </div>
    </div>
  );
}
