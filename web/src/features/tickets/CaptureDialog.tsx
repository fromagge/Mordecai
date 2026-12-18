import { useEffect, useRef, useState } from "react";
import { ImagePlus, Loader2, Mic, Square, Trash2, X } from "lucide-react";
import { api } from "@/api/client";
import { Modal, toastError } from "@/components/ui/Dialogs";
import { cn } from "@/lib/util";
import { IMAGE_TYPES, MAX_IMAGE_BYTES } from "@/features/chat/images";
import { clock, recordingSupported, useRecorder, type Clip } from "./useRecorder";

const MAX_SHOTS = 10;

interface Shot {
  id: string;
  file: File;
  url: string;
}

export default function CaptureDialog({
  projectId,
  ticketId,
  autoRecord,
  onClose,
  onCreated,
}: {
  projectId: string;
  ticketId?: string;
  autoRecord?: boolean;
  onClose: () => void;
  onCreated?: (id: string) => void;
}) {
  const [clips, setClips] = useState<Clip[]>([]);
  const [shots, setShots] = useState<Shot[]>([]);
  const [context, setContext] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [dragging, setDragging] = useState(false);
  const picker = useRef<HTMLInputElement>(null);
  const clipsRef = useRef(clips);
  clipsRef.current = clips;
  const shotsRef = useRef(shots);
  shotsRef.current = shots;
  const recorder = useRecorder((clip) => setClips((list) => [...list, clip]));

  const addFiles = (files: File[]) => {
    const problems: string[] = [];
    const accepted: Shot[] = [];
    for (const file of files) {
      if (!(IMAGE_TYPES as readonly string[]).includes(file.type))
        problems.push(`${file.name || "File"} is not a PNG, JPEG, GIF or WebP image`);
      else if (file.size > MAX_IMAGE_BYTES)
        problems.push(`${file.name || "Image"} is larger than 5 MB`);
      else accepted.push({ id: crypto.randomUUID(), file, url: URL.createObjectURL(file) });
    }
    setShots((list) => {
      const room = Math.max(0, MAX_SHOTS - list.length);
      if (accepted.length > room) problems.push(`At most ${MAX_SHOTS} screenshots`);
      accepted.slice(room).forEach((shot) => URL.revokeObjectURL(shot.url));
      return [...list, ...accepted.slice(0, room)];
    });
    setNotice(problems.join(". "));
  };

  useEffect(() => {
    const onPaste = (event: ClipboardEvent) => {
      const files = [...(event.clipboardData?.files ?? [])];
      if (files.length) {
        event.preventDefault();
        addFiles(files);
      }
    };
    document.addEventListener("paste", onPaste);
    return () => document.removeEventListener("paste", onPaste);
  }, []);

  useEffect(() => {
    if (autoRecord) recorder.start();
  }, []);

  useEffect(
    () => () => {
      clipsRef.current.forEach((clip) => URL.revokeObjectURL(clip.url));
      shotsRef.current.forEach((shot) => URL.revokeObjectURL(shot.url));
    },
    [],
  );

  const empty = !clips.length && !shots.length && !context.trim();
  const submit = async () => {
    if (recorder.recording) recorder.stop();
    setBusy(true);
    try {
      const capture = {
        audio: clips.map((clip) => ({ blob: clip.blob, duration: clip.duration })),
        images: shots.map((shot) => shot.file),
        context,
      };
      const ticket = ticketId
        ? await api.addWorkTicketInputs(projectId, ticketId, capture)
        : await api.createWorkTicket(projectId, capture);
      onCreated?.(ticket.id);
      onClose();
    } catch (reason) {
      toastError(reason);
      setBusy(false);
    }
  };

  return (
    <Modal label={ticketId ? "Add to ticket" : "New ticket"} onClose={onClose} width={560}>
      <div
        className="space-y-4 p-5"
        data-testid="capture-dialog"
        onDragOver={(event) => {
          if (event.dataTransfer.types.includes("Files")) {
            event.preventDefault();
            setDragging(true);
          }
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(event) => {
          setDragging(false);
          if (event.dataTransfer.files.length) {
            event.preventDefault();
            addFiles([...event.dataTransfer.files]);
          }
        }}
      >
        <div className="flex items-start justify-between gap-3">
          <div>
            <h2 className="font-hoves text-md font-medium text-ink">
              {ticketId ? "Add to this ticket" : "New ticket"}
            </h2>
            <p className="mt-0.5 text-xs text-ink-3">
              Say what is wrong or what you want, show a screenshot, add context. It becomes a
              ticket that is ready to work on.
            </p>
          </div>
          <button className="icon-btn h-7 w-7" aria-label="Close" onClick={onClose}>
            <X size={14} />
          </button>
        </div>

        <section className="space-y-2" aria-label="Voice">
          <div className="flex items-center gap-3 rounded-xl border border-white/[0.06] bg-white/[0.02] p-3">
            <button
              type="button"
              aria-label={recorder.recording ? "Stop recording" : "Record"}
              disabled={!recordingSupported()}
              onClick={recorder.recording ? recorder.stop : recorder.start}
              className={cn(
                "flex h-14 w-14 shrink-0 items-center justify-center rounded-full text-white " +
                  "transition-colors disabled:opacity-40",
                recorder.recording ? "bg-err hover:bg-err/80" : "bg-accent hover:bg-accent/80",
              )}
            >
              {recorder.recording ? <Square size={20} fill="currentColor" /> : <Mic size={22} />}
            </button>
            <div className="min-w-0 flex-1">
              <div className="flex items-baseline gap-2">
                <span className="font-mono text-lg tabular-nums text-ink" data-testid="elapsed">
                  {clock(recorder.elapsed)}
                </span>
                <span className="text-xs text-ink-3">
                  {recorder.recording
                    ? "Recording…"
                    : clips.length
                      ? "Record another clip"
                      : recordingSupported()
                        ? "Press to record"
                        : "Recording is not available here"}
                </span>
              </div>
              <div
                className="mt-2 h-1.5 overflow-hidden rounded-full bg-white/[0.06]"
                role="meter"
                aria-label="Input level"
                aria-valuemin={0}
                aria-valuemax={1}
                aria-valuenow={recorder.level}
              >
                <div
                  className="h-full rounded-full bg-ok transition-[width] duration-75"
                  style={{ width: `${Math.round(recorder.level * 100)}%` }}
                />
              </div>
            </div>
          </div>
          {recorder.error && <p className="text-xs text-err">{recorder.error}</p>}
          {clips.map((clip, index) => (
            <div key={clip.id} className="flex items-center gap-2" data-testid="clip">
              <span className="w-14 shrink-0 text-2xs text-ink-3">
                Clip {index + 1} · {clock(clip.duration)}
              </span>
              <audio controls src={clip.url} className="h-8 min-w-0 flex-1" />
              <button
                className="icon-btn h-7 w-7"
                aria-label={`Remove clip ${index + 1}`}
                onClick={() => {
                  URL.revokeObjectURL(clip.url);
                  setClips((list) => list.filter((item) => item.id !== clip.id));
                }}
              >
                <Trash2 size={13} />
              </button>
            </div>
          ))}
        </section>

        <section aria-label="Screenshots" className="space-y-2">
          <button
            type="button"
            onClick={() => picker.current?.click()}
            className={cn(
              "flex w-full items-center justify-center gap-2 rounded-xl border border-dashed " +
                "px-3 py-4 text-xs text-ink-3 transition-colors hover:text-ink-2",
              dragging ? "border-accent bg-accent/10 text-ink" : "border-white/[0.12]",
            )}
          >
            <ImagePlus size={15} />
            Paste, drop or choose screenshots
          </button>
          <input
            ref={picker}
            type="file"
            accept={IMAGE_TYPES.join(",")}
            multiple
            hidden
            aria-label="Choose screenshots"
            onChange={(event) => {
              addFiles([...(event.target.files ?? [])]);
              event.target.value = "";
            }}
          />
          {notice && <p className="text-xs text-warn">{notice}</p>}
          {shots.length > 0 && (
            <ul className="flex flex-wrap gap-2">
              {shots.map((shot) => (
                <li
                  key={shot.id}
                  data-testid="shot"
                  className="relative h-16 w-24 overflow-hidden rounded-lg border border-white/[0.08]"
                >
                  <img src={shot.url} alt="Screenshot" className="h-full w-full object-cover" />
                  <button
                    aria-label="Remove screenshot"
                    className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-black/70 text-white"
                    onClick={() => {
                      URL.revokeObjectURL(shot.url);
                      setShots((list) => list.filter((item) => item.id !== shot.id));
                    }}
                  >
                    <X size={11} />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>

        <textarea
          className="input min-h-[5rem] text-sm"
          placeholder="Anything else? (optional)"
          aria-label="Context"
          value={context}
          onChange={(event) => setContext(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Enter" && (event.metaKey || event.ctrlKey) && !empty && !busy)
              submit();
          }}
        />

        <div className="flex justify-end gap-2">
          <button className="btn" onClick={onClose}>
            Cancel
          </button>
          <button
            className="btn btn-primary gap-1.5"
            disabled={empty || busy}
            onClick={submit}
            data-testid="create-ticket"
          >
            {busy && <Loader2 size={13} className="animate-spin" />}
            {ticketId ? "Add" : "Create"}
          </button>
        </div>
      </div>
    </Modal>
  );
}
