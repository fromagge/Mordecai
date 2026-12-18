import { useEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from "lucide-react";
import { cn } from "@/lib/util";

export interface ConfirmOpts {
  title: string;
  body?: ReactNode;
  confirmLabel?: string;
  danger?: boolean;
}
export interface Suggestion {
  value: string;
  label?: string;
  hint?: string;
}
export interface PromptOpts {
  title: string;
  label?: string;
  initial?: string;
  placeholder?: string;
  confirmLabel?: string;
  suggestions?: Suggestion[];
  mono?: boolean;
  validate?: (text: string) => string | null;
}
type Toast = {
  id: number;
  text: string;
  kind: "info" | "ok" | "error";
  action?: { label: string; run: () => void };
};

type Req =
  | { kind: "confirm"; opts: ConfirmOpts; resolve: (flag: boolean) => void }
  | { kind: "prompt"; opts: PromptOpts; resolve: (text: string | null) => void };

let push: ((req: Req) => void) | null = null;
let pushToast: ((omit: Omit<Toast, "id">) => void) | null = null;

export const confirmDialog = (opts: ConfirmOpts) =>
  new Promise<boolean>((resolve) =>
    push ? push({ kind: "confirm", opts, resolve }) : resolve(window.confirm(opts.title)),
  );
export const promptDialog = (opts: PromptOpts) =>
  new Promise<string | null>((resolve) =>
    push
      ? push({ kind: "prompt", opts, resolve })
      : resolve(window.prompt(opts.title, opts.initial ?? "")),
  );
// An expired Slack login shows on the Slack page and the sidebar instead (SlackPage.tsx).
export const toast = (text: string, kind: Toast["kind"] = "info", action?: Toast["action"]) => {
  if (kind === "error" && text.includes("Slack session expired")) return;
  pushToast?.({ text, kind, action });
};
/** Shows a failed request's message (use as a promise's catch handler). */
export const toastError = (data: unknown) =>
  toast(
    data instanceof Error
      ? data.message
      : ((data as { message?: string })?.message ?? String(data)),
    "error",
  );

export function Modal({
  children,
  onClose,
  label,
  width = 440,
}: {
  children: ReactNode;
  onClose: () => void;
  label: string;
  width?: number;
}) {
  useEffect(() => {
    const callback = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        onClose();
      }
    };
    window.addEventListener("keydown", callback, true);
    return () => window.removeEventListener("keydown", callback, true);
  }, [onClose]);
  return createPortal(
    <div
      className={
        "fixed inset-0 z-[80] flex items-start justify-center bg-black/60 pt-[14vh] " +
        "backdrop-blur-[2px] animate-fade-in max-md:items-end max-md:pt-0"
      }
      onMouseDown={onClose}
    >
      <div
        role="dialog"
        aria-label={label}
        aria-modal="true"
        style={{ width: `${width / 16}rem` }}
        className={
          "max-h-[80vh] max-w-[92vw] overflow-y-auto rounded-xl border " +
          "border-line-strong bg-overlay shadow-pop animate-pop-in max-md:max-h-[88vh] " +
          "max-md:!w-full max-md:max-w-none max-md:rounded-b-none max-md:border-x-0 " +
          "max-md:border-b-0 max-md:pb-safe max-md:shadow-sheet max-md:animate-sheet-up"
        }
        onMouseDown={(event) => event.stopPropagation()}
      >
        {children}
      </div>
    </div>,
    document.body,
  );
}

function ConfirmView({ opts, done }: { opts: ConfirmOpts; done: (flag: boolean) => void }) {
  const ok = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    ok.current?.focus();
  }, []);
  return (
    <Modal label={opts.title} onClose={() => done(false)}>
      <div className="flex gap-3 p-5">
        {opts.danger && (
          <div
            className={
              "flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-err/10 " +
              "text-err"
            }
          >
            <AlertTriangle size={16} />
          </div>
        )}
        <div className="min-w-0 flex-1">
          <h2 className="font-hoves text-md font-medium text-ink">{opts.title}</h2>
          {opts.body && (
            <div className="mt-1.5 text-sm leading-relaxed text-ink-2">{opts.body}</div>
          )}
        </div>
      </div>
      <div
        className={"flex justify-end gap-2 border-t border-line px-5 py-3 max-md:[&>button]:flex-1"}
      >
        <button className="btn" onClick={() => done(false)}>
          Cancel
        </button>
        <button
          ref={ok}
          className={opts.danger ? "btn btn-danger-solid" : "btn btn-primary"}
          onClick={() => done(true)}
        >
          {opts.confirmLabel ?? "Confirm"}
        </button>
      </div>
    </Modal>
  );
}

function PromptView({ opts, done }: { opts: PromptOpts; done: (text: string | null) => void }) {
  const [text, setV] = useState(opts.initial ?? "");
  const [sel, setSel] = useState(-1);
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  const sug = (opts.suggestions ?? [])
    .filter(
      (suggestion) =>
        !text ||
        `${suggestion.value} ${suggestion.label ?? ""} ${suggestion.hint ?? ""}`
          .toLowerCase()
          .includes(text.toLowerCase()),
    )
    .slice(0, 8);
  const err = text.trim() && opts.validate ? opts.validate(text.trim()) : null;
  const submit = (val = text) => {
    const trimItem = val.trim();
    if (trimItem && !(opts.validate && opts.validate(trimItem))) done(trimItem);
  };
  return (
    <Modal label={opts.title} onClose={() => done(null)}>
      <form
        className="p-5"
        onSubmit={(event) => {
          event.preventDefault();
          submit(sel >= 0 && sug[sel] ? sug[sel].value : text);
        }}
      >
        <h2 className="mb-3 font-hoves text-md font-medium text-ink">{opts.title}</h2>
        {opts.label && <label className="label">{opts.label}</label>}
        <input
          ref={input}
          className={cn("input", opts.mono && "font-mono")}
          value={text}
          placeholder={opts.placeholder}
          onChange={(event) => {
            setV(event.target.value);
            setSel(-1);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" && sug.length) {
              event.preventDefault();
              setSel((count) => Math.min(count + 1, sug.length - 1));
            } else if (event.key === "ArrowUp" && sug.length) {
              event.preventDefault();
              setSel((count) => Math.max(count - 1, -1));
            }
          }}
        />
        {err && <div className="mt-1.5 text-xs text-err">{err}</div>}
        {sug.length > 0 && (
          <div
            className={
              "mt-2 max-h-56 overflow-y-auto rounded-md border border-white/[0.06] " +
              "bg-black/20 p-1"
            }
          >
            {sug.map((suggestion, i) => (
              <button
                type="button"
                key={suggestion.value}
                onMouseEnter={() => setSel(i)}
                onClick={() => submit(suggestion.value)}
                className={cn(
                  "flex w-full items-center gap-2 rounded px-2 py-1 text-left text-sm",
                  i === sel ? "bg-white/[0.08] text-white" : "text-ink-2",
                )}
              >
                <span className={cn("shrink-0", opts.mono && "font-mono text-xs")}>
                  {suggestion.label ?? suggestion.value}
                </span>
                {suggestion.hint && (
                  <span className="min-w-0 flex-1 truncate text-xs text-ink-3">
                    {suggestion.hint}
                  </span>
                )}
              </button>
            ))}
          </div>
        )}
        <div className="mt-4 flex justify-end gap-2 max-md:[&>button]:flex-1">
          <button type="button" className="btn" onClick={() => done(null)}>
            Cancel
          </button>
          <button type="submit" className="btn btn-primary" disabled={!text.trim() || !!err}>
            {opts.confirmLabel ?? "OK"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function DialogHost() {
  const [queue, setQueue] = useState<Req[]>([]);
  const [toasts, setToasts] = useState<Toast[]>([]);
  useEffect(() => {
    let count = 0;
    push = (req) => setQueue((reqs) => [...reqs, req]);
    pushToast = (omit) => {
      const id = ++count;
      setToasts((toasts) => [...toasts.slice(-3), { ...omit, id }]);
      window.setTimeout(
        () => setToasts((toasts) => toasts.filter((toastItem) => toastItem.id !== id)),
        omit.kind === "error" ? 7000 : 3500,
      );
    };
    return () => {
      push = null;
      pushToast = null;
    };
  }, []);
  const cur = queue[0];
  const finish = (value: any) => {
    (cur?.resolve as ((value: any) => void) | undefined)?.(value);
    setQueue((reqs) => reqs.slice(1));
  };
  return (
    <>
      {cur?.kind === "confirm" && <ConfirmView key={queue.length} opts={cur.opts} done={finish} />}
      {cur?.kind === "prompt" && <PromptView key={queue.length} opts={cur.opts} done={finish} />}
      {toasts.length > 0 &&
        createPortal(
          <div
            className={
              "pointer-events-none fixed bottom-9 right-4 z-[90] flex flex-col items-end " +
              "gap-2 max-md:inset-x-3 max-md:bottom-auto " +
              "max-md:top-[calc(env(safe-area-inset-top)+0.75rem)] max-md:items-stretch"
            }
          >
            {toasts.map((toastItem) => {
              const Icon =
                toastItem.kind === "ok"
                  ? CheckCircle2
                  : toastItem.kind === "error"
                    ? XCircle
                    : Info;
              return (
                <div
                  key={toastItem.id}
                  role="status"
                  className={
                    "pointer-events-auto flex max-w-[23.75rem] items-center gap-2.5 " +
                    "rounded-lg border border-line-strong bg-overlay/95 " +
                    "max-md:max-w-none py-2 pl-3 pr-2 text-sm text-ink shadow-pop " +
                    "backdrop-blur animate-slide-up"
                  }
                >
                  <Icon
                    size={15}
                    className={cn(
                      "shrink-0",
                      toastItem.kind === "ok"
                        ? "text-ok"
                        : toastItem.kind === "error"
                          ? "text-err"
                          : "text-info",
                    )}
                  />
                  <span className="min-w-0 flex-1">{toastItem.text}</span>
                  {toastItem.action && (
                    <button
                      className="btn h-6 px-2"
                      onClick={() => {
                        toastItem.action!.run();
                        setToasts((toasts) =>
                          toasts.filter((currentToast) => currentToast.id !== toastItem.id),
                        );
                      }}
                    >
                      {toastItem.action.label}
                    </button>
                  )}
                  <button
                    aria-label="Dismiss"
                    className="icon-btn h-5 w-5"
                    onClick={() =>
                      setToasts((toasts) =>
                        toasts.filter((currentToast) => currentToast.id !== toastItem.id),
                      )
                    }
                  >
                    <X size={12} />
                  </button>
                </div>
              );
            })}
          </div>,
          document.body,
        )}
    </>
  );
}
