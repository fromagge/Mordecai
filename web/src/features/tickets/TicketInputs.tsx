import { useEffect, useState } from "react";
import { ChevronDown, Mic, Trash2 } from "lucide-react";
import { api } from "@/api/client";
import type { WorkTicket, WorkTicketInput } from "@/types";
import { toastError } from "@/components/ui/Dialogs";
import { cn } from "@/lib/util";
import { blobUrl, control } from "./ticketUi";
import { clock } from "./useRecorder";

function Transcript({
  input,
  onSave,
}: {
  input: WorkTicketInput;
  onSave: (value: string) => void;
}) {
  const [text, setText] = useState(input.transcript);
  useEffect(() => setText(input.transcript), [input.transcript]);
  if (input.transcript_status === "unavailable")
    return <p className="text-xs text-warn">Transcription not set up</p>;
  if (input.transcript_status === "failed")
    return (
      <p className="text-xs text-err">
        Transcription failed{input.transcript_error ? `: ${input.transcript_error}` : ""}
      </p>
    );
  if (input.transcript_status === "pending")
    return <p className="text-xs text-[var(--jr-muted)]">Waiting for transcription…</p>;
  return (
    <textarea
      aria-label="Transcript"
      className={cn(control, "h-auto min-h-[4rem] w-full py-1.5 leading-5")}
      value={text}
      onChange={(event) => setText(event.target.value)}
      onBlur={() => text !== input.transcript && onSave(text)}
    />
  );
}
export default function TicketInputs({
  projectId,
  ticketId,
  inputs,
  fallbackCount,
  onDetail,
  onZoom,
}: {
  projectId: string;
  ticketId: string;
  inputs: WorkTicketInput[];
  fallbackCount: number;
  onDetail: (ticket: WorkTicket) => void;
  onZoom: (url: string) => void;
}) {
  return (
    <details className="group rounded-lg border border-[var(--jr-line)]" data-testid="raw-inputs">
      <summary
        className={
          "flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-sm " +
          "font-semibold text-[var(--jr-strong)]"
        }
      >
        <ChevronDown size={14} className="transition-transform group-open:rotate-180" />
        Original inputs
        <span className="text-xs font-normal text-[var(--jr-muted)]">
          {inputs.length || fallbackCount}
        </span>
      </summary>
      <div className="space-y-4 border-t border-[var(--jr-line)] p-3">
        {inputs.map((input) => (
          <div key={input.id} className="space-y-1.5" data-testid={`input-${input.kind}`}>
            <div className="flex items-center gap-2 text-xs text-[var(--jr-muted)]">
              {input.kind === "audio" && <Mic size={12} />}
              {input.kind === "audio"
                ? `Voice note · ${clock(input.duration)}`
                : input.kind === "image"
                  ? "Screenshot"
                  : "Context"}
              <span className="flex-1" />
              <button
                className="icon-btn h-6 w-6"
                aria-label={`Remove ${input.kind}`}
                onClick={() =>
                  api
                    .deleteWorkTicketInput(projectId, ticketId, input.id)
                    .then(onDetail, toastError)
                }
              >
                <Trash2 size={12} />
              </button>
            </div>
            {input.kind === "audio" && (
              <>
                <audio controls src={blobUrl(input.blob_id)} className="h-9 w-full" />
                <Transcript
                  input={input}
                  onSave={(value) =>
                    api
                      .editWorkTicketInput(projectId, ticketId, input.id, {
                        transcript: value,
                      })
                      .then(onDetail, toastError)
                  }
                />
              </>
            )}
            {input.kind === "image" && (
              <button
                type="button"
                aria-label="Enlarge screenshot"
                onClick={() => onZoom(blobUrl(input.blob_id))}
              >
                <img
                  src={blobUrl(input.blob_id)}
                  alt="Screenshot"
                  className="max-h-40 rounded-lg border border-[var(--jr-line)]"
                />
              </button>
            )}
            {input.kind === "text" && (
              <textarea
                aria-label="Context"
                className={cn(control, "h-auto min-h-[4rem] w-full py-1.5 leading-5")}
                defaultValue={input.text}
                onBlur={(event) =>
                  event.target.value !== input.text &&
                  api
                    .editWorkTicketInput(projectId, ticketId, input.id, {
                      text: event.target.value,
                    })
                    .then(onDetail, toastError)
                }
              />
            )}
          </div>
        ))}
        {!inputs.length && <p className="text-xs text-[var(--jr-muted)]">Loading…</p>}
        <p className="text-2xs text-[var(--jr-muted)]">
          After editing a transcript or the context, press Reprocess to rewrite the ticket.
        </p>
      </div>
    </details>
  );
}
