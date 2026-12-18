import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ChangeEvent,
  type ReactNode,
  type RefObject,
} from "react";
import { createPortal } from "react-dom";
import {
  ArrowUp,
  Camera,
  Check,
  FileText,
  Image as ImageIcon,
  Loader2,
  Mic,
  Plus,
  Square,
  X,
} from "lucide-react";
import { pickAttachments, type Attached } from "./images";
import { AttachSheet, FileChip, GHOST, RecDot, ROUND, Waveform } from "./ComposerParts";
import { useIsTouch } from "@/lib/media";
import { api } from "@/api/client";
import { toastError } from "@/components/ui/Dialogs";
import { clock, recordingSupported, useRecorder } from "@/features/tickets/useRecorder";
import { cn, rid } from "@/lib/util";
import { useStore } from "@/store/storeContext";

export function useAttachments() {
  const [imgs, setImgs] = useState<Attached[]>([]);
  const [err, setErr] = useState("");
  const add = (files: File[]) => {
    const { ok, errors } = pickAttachments(files, imgs);
    setErr(errors.join("; "));
    if (ok.length)
      setImgs((attacheds) => [
        ...attacheds,
        ...ok.map(({ file, kind }) => ({
          id: rid("img"),
          file,
          kind,
          url: URL.createObjectURL(file),
        })),
      ]);
  };
  const remove = (id: string) =>
    setImgs((attacheds) => {
      attacheds.filter((i) => i.id === id).forEach((i) => URL.revokeObjectURL(i.url));
      return attacheds.filter((i) => i.id !== id);
    });
  const clear = () => {
    setImgs([]);
    setErr("");
  };
  return { imgs, err, setErr, add, remove, clear };
}
export type Attachments = ReturnType<typeof useAttachments>;

export default function Composer({
  text,
  setText,
  att,
  onSend,
  canSend,
  disabled,
  busy,
  placeholder,
  autoFocus,
  tools,
  running,
  onInterrupt,
  above,
  onImage,
  onEscape,
  inputRef,
  onVoice,
}: {
  text: string;
  setText: (text: string) => void;
  att: Attachments;
  onSend: () => void;
  canSend: boolean;
  disabled?: boolean;
  busy?: boolean;
  placeholder: string;
  autoFocus?: boolean;
  tools?: ReactNode;
  running?: boolean;
  onInterrupt?: () => void;
  above?: ReactNode;
  onImage?: (src: string) => void;
  onEscape?: () => void;
  inputRef?: RefObject<HTMLTextAreaElement>;
  /** Send a voice note in one tap: the parent transcribes it and sends, while the box frees up. */
  onVoice?: (audio: Blob, clip: { peaks: number[]; duration: number; url: string }) => void;
}) {
  const touch = useIsTouch();
  // The hub says whether voice notes are on; without a store (or an older hub) assume yes.
  const voiceOn = useStore()?.state.transcribe_enabled !== false;
  const [dragging, setDragging] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [transcribing, setTranscribing] = useState(false);
  const own = useRef<HTMLTextAreaElement>(null);
  const ta = inputRef ?? own;
  const files = useRef<HTMLInputElement>(null);
  const photos = useRef<HTMLInputElement>(null);
  const camera = useRef<HTMLInputElement>(null);
  const caret = useRef<[number, number] | null>(null);
  const heard = useRef(0);
  const latest = useRef({ text, setText });
  latest.current = { text, setText };

  const sendVoice = useRef(false);
  const rec = useRecorder((clip) => {
    if (sendVoice.current && onVoice) {
      sendVoice.current = false;
      onVoice(clip.blob, clip);
      return;
    }
    setTranscribing(true);
    api
      .transcribe(clip.blob)
      .then((spoken) => {
        spoken = spoken.trim();
        if (!spoken) return;
        const { text: current, setText: set } = latest.current;
        const [from, to] = caret.current ?? [current.length, current.length];
        const before = current.slice(0, from);
        const after = current.slice(to);
        const lead = before && !/\s$/.test(before) ? " " : "";
        const next = before + lead + spoken + after;
        const at = (before + lead + spoken).length;
        set(next);
        setTimeout(() => {
          ta.current?.focus();
          ta.current?.setSelectionRange(at, at);
        }, 0);
      })
      .catch((reason) =>
        toastError(
          reason instanceof Error && reason.message
            ? new Error(reason.message[0]!.toUpperCase() + reason.message.slice(1))
            : reason,
        ),
      )
      .finally(() => setTranscribing(false));
  });
  const dictating = rec.recording || transcribing;
  const picked = (event: ChangeEvent<HTMLInputElement>) => {
    att.add([...(event.target.files ?? [])]);
    event.target.value = "";
  };
  const startDictation = () => {
    const el = ta.current;
    caret.current = el ? [el.selectionStart, el.selectionEnd] : null;
    sendVoice.current = false;
    void rec.start();
  };
  useEffect(() => {
    if (rec.error) toastError(new Error(rec.error));
  }, [rec.error]);
  const stopMode = !!(running && onInterrupt && !canSend && !busy);

  useLayoutEffect(() => {
    const el = ta.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${el.scrollHeight + 2}px`;
  }, [text, ta]);
  useEffect(() => {
    if (autoFocus) ta.current?.focus();
  }, [autoFocus, ta]);

  const send = () => {
    if (canSend && !disabled && !busy) onSend();
  };
  return (
    <div
      className="shrink-0 px-3 pt-1 md:px-5"
      style={{ paddingBottom: "max(0.75rem, env(safe-area-inset-bottom))" }}
    >
      <div className="mx-auto w-full max-w-[57.5rem]">
        {above}
        <div
          className={cn(
            "rounded-[22px] border bg-raised shadow-card transition-[border-color,box-shadow] duration-150 " +
              "focus-within:border-accent/40",
            dragging ? "border-accent" : rec.recording ? "border-err/35" : "border-line-strong",
          )}
          style={
            rec.recording
              ? {
                  boxShadow: `0 0 0 ${2 + rec.level * 5}px rgba(248,113,113,${0.05 + rec.level * 0.1})`,
                }
              : undefined
          }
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
              att.add([...event.dataTransfer.files]);
            }
          }}
        >
          {att.imgs.length > 0 && (
            <div className="flex flex-wrap gap-2 px-2.5 pt-2.5">
              {att.imgs.map((i) => (
                <div key={i.id} className="relative">
                  {i.kind === "image" ? (
                    <img
                      src={i.url}
                      alt={i.file.name || "Pasted image"}
                      className={
                        "h-16 w-16 cursor-zoom-in rounded-md border border-line-strong " +
                        "object-cover"
                      }
                      onClick={() => onImage?.(i.url)}
                    />
                  ) : (
                    <FileChip
                      name={i.file.name || "Pasted file"}
                      size={i.file.size}
                      className="h-16"
                    />
                  )}
                  <button
                    aria-label={`Remove ${i.file.name || "attachment"}`}
                    title="Remove"
                    className={
                      "absolute -right-1.5 -top-1.5 flex h-5 w-5 !min-h-0 !min-w-0 items-center " +
                      "justify-center rounded-full border border-line-strong bg-raised " +
                      "text-ink-2 after:absolute after:-inset-2.5 after:content-[''] " +
                      "hover:text-white"
                    }
                    onClick={() => att.remove(i.id)}
                  >
                    <X size={10} />
                  </button>
                </div>
              ))}
            </div>
          )}
          {!dictating && (
            <textarea
              ref={ta}
              aria-label="Message"
              rows={1}
              value={text}
              disabled={disabled}
              placeholder={placeholder}
              enterKeyHint={touch ? "enter" : "send"}
              className={
                "composer-input block max-h-[min(8.5rem,25vh)] min-h-[2.75rem] overflow-y-auto w-full resize-none border-0 " +
                "bg-transparent px-4 pb-1 pt-3 text-sm leading-relaxed text-ink " +
                "outline-none focus:ring-0 md:max-h-[18rem]"
              }
              onChange={(event) => setText(event.target.value)}
              onPaste={(event) => {
                const fs = [...event.clipboardData.files];
                if (fs.length) {
                  event.preventDefault();
                  att.add(fs);
                }
              }}
              onKeyDown={(event) => {
                if (event.key === "Escape" && onEscape) {
                  event.preventDefault();
                  onEscape();
                  return;
                }
                if (
                  event.key !== "Enter" ||
                  event.shiftKey ||
                  event.nativeEvent.isComposing ||
                  event.nativeEvent.keyCode === 229
                )
                  return;
                if (touch && !(event.metaKey || event.ctrlKey)) return;
                event.preventDefault();
                send();
              }}
            />
          )}
          {att.err && <div className="px-3 pb-1 text-xs text-err">{att.err}</div>}
          <input ref={files} type="file" multiple hidden onChange={picked} />
          <input ref={photos} type="file" multiple hidden accept="image/*" onChange={picked} />
          <input
            ref={camera}
            type="file"
            hidden
            accept="image/*"
            capture="environment"
            onChange={picked}
          />
          {dictating ? (
            <div className="voice-row-in flex items-center gap-2 px-2 pb-2 pt-2">
              <RecDot level={rec.recording ? rec.level : 0} />
              <Waveform level={rec.level} active={rec.recording} />
              <span className="w-9 shrink-0 text-xs tabular-nums text-ink-2">
                {clock(rec.recording ? rec.elapsed : heard.current)}
              </span>
              <button
                type="button"
                aria-label="Cancel recording"
                title="Discard recording"
                className={cn(ROUND, GHOST)}
                disabled={!rec.recording}
                onClick={rec.cancel}
              >
                <X size={16} />
              </button>
              {onVoice ? (
                <button
                  type="button"
                  aria-label="Send voice note"
                  title="Send"
                  className={cn(ROUND, "bg-accent text-white hover:bg-accent-hover")}
                  disabled={!rec.recording || disabled}
                  onClick={() => {
                    heard.current = rec.elapsed;
                    sendVoice.current = true;
                    rec.stop();
                  }}
                >
                  <ArrowUp size={16} strokeWidth={2.4} />
                </button>
              ) : (
                <button
                  type="button"
                  aria-label="Use recording"
                  title="Transcribe"
                  className={cn(ROUND, "bg-accent text-white hover:bg-accent-hover")}
                  disabled={!rec.recording}
                  onClick={() => {
                    heard.current = rec.elapsed;
                    rec.stop();
                  }}
                >
                  {transcribing ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <Check size={16} strokeWidth={2.4} />
                  )}
                </button>
              )}
            </div>
          ) : (
            <div className="flex items-center gap-1.5 px-2 pb-2">
              <button
                type="button"
                className={cn(ROUND, GHOST)}
                title="Attach"
                aria-label="Attach files"
                disabled={disabled}
                onClick={() => (touch ? setSheet(true) : files.current?.click())}
              >
                <Plus size={18} />
              </button>
              {tools}
              <div className="flex-1" />
              {voiceOn && recordingSupported() && (
                <button
                  type="button"
                  className={cn(ROUND, GHOST)}
                  title="Dictate"
                  aria-label="Dictate"
                  disabled={disabled}
                  onClick={startDictation}
                >
                  <Mic size={16} />
                </button>
              )}
              {stopMode ? (
                <button
                  type="button"
                  aria-label="Stop response"
                  title="Interrupt the current turn"
                  className={cn(ROUND, "bg-[#e8e8ea] text-[#17171a] hover:bg-white")}
                  onClick={onInterrupt}
                >
                  <Square size={12} fill="currentColor" />
                </button>
              ) : (
                <button
                  type="button"
                  aria-label="Send"
                  title={touch ? "Send" : "Send (Enter)"}
                  disabled={!canSend || disabled || busy}
                  onClick={send}
                  className={cn(
                    ROUND,
                    "bg-accent text-white transition-opacity hover:bg-accent-hover " +
                      "disabled:opacity-30",
                  )}
                >
                  {busy ? (
                    <Loader2 size={16} className="animate-spin" />
                  ) : (
                    <ArrowUp size={16} strokeWidth={2.4} />
                  )}
                </button>
              )}
            </div>
          )}
          {sheet && (
            <AttachSheet
              onClose={() => setSheet(false)}
              onPick={(which) => {
                setSheet(false);
                (which === "camera"
                  ? camera
                  : which === "photos"
                    ? photos
                    : files
                ).current?.click();
              }}
            />
          )}
        </div>
      </div>
    </div>
  );
}

export { FileChip } from "./ComposerParts";
