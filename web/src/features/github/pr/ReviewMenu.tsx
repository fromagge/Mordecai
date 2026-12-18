import { useEffect, useRef, useState } from "react";
import { ChevronDown, X as XIcon } from "lucide-react";
import { MdEditor } from "./MdEditor";

// GitHub's "Submit review" button and "Finish your review" popover from the Files changed toolbar.
export function ReviewMenu({
  body,
  setBody,
  review,
  setReview,
  busy,
  didApprove,
  onSubmit,
}: {
  body: string;
  setBody: (text: string) => void;
  review: string;
  setReview: (text: string) => void;
  busy: boolean;
  didApprove: boolean;
  onSubmit: () => Promise<boolean>;
}) {
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      if (
        !box.current?.contains(event.target as Node) &&
        !(event.target as Element)?.closest?.("[role=dialog], [role=alertdialog]")
      )
        setOpen(false);
    };
    const esc = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    document.addEventListener("mousedown", away);
    document.addEventListener("keydown", esc);
    return () => {
      document.removeEventListener("mousedown", away);
      document.removeEventListener("keydown", esc);
    };
  }, [open]);
  const options = [
    ["comment", "Comment", "Submit general feedback without explicit approval."],
    [
      "approve",
      didApprove ? "Approve (again)" : "Approve",
      "Give feedback and approve these changes.",
    ],
    [
      "request_changes",
      "Request changes",
      "Submit feedback that must be addressed before merging.",
    ],
  ] as const;
  const ready = !busy && (review === "approve" || !!body.trim());
  return (
    <div ref={box} className="relative">
      <button
        className="gh-btn gh-btn-primary !h-7 gap-1 !px-2 !text-xs"
        aria-expanded={open}
        aria-haspopup="dialog"
        onClick={() => setOpen(!open)}
      >
        Submit review
        <ChevronDown size={14} />
      </button>
      {open && (
        <div
          role="dialog"
          aria-label="Finish your review"
          className={
            "absolute right-0 top-full z-40 mt-2 w-[40rem] max-w-[calc(100vw-2rem)] rounded-xl " +
            "bg-[var(--gh-inset)] text-base text-[var(--gh-fg)] " +
            "shadow-[0_0_0_1px_#3d444d,0_6px_12px_-3px_rgba(1,4,9,0.4)," +
            "0_6px_18px_0_rgba(1,4,9,0.4)]"
          }
        >
          <header className="flex items-center justify-between px-4 pb-2 pt-3">
            <h2 className="text-base font-semibold">Finish your review</h2>
            <button
              className={
                "flex h-8 w-8 items-center justify-center rounded-md text-[var(--gh-muted)] " +
                "hover:bg-white/[0.06] hover:text-[var(--gh-fg)]"
              }
              aria-label="Close"
              onClick={() => setOpen(false)}
            >
              <XIcon size={16} />
            </button>
          </header>
          <div className="px-4 pb-4">
            <MdEditor
              label="Review body"
              value={body}
              onChange={setBody}
              placeholder="Leave a comment"
              autoFocus
            />
            <fieldset className="mt-4 space-y-3">
              <legend className="sr-only">Review event</legend>
              {options.map(([id, title, desc]) => (
                <label key={id} className="flex cursor-pointer gap-2">
                  <input
                    type="radio"
                    name="review-event"
                    className="mt-[0.1875rem] h-4 w-4 shrink-0 accent-[#1f6feb]"
                    checked={review === id}
                    onChange={() => setReview(id)}
                  />
                  <span>
                    <span className="block font-semibold leading-[1.3125rem]">{title}</span>
                    <span className="block text-xs leading-[1.125rem] text-[var(--gh-muted)]">
                      {desc}
                    </span>
                  </span>
                </label>
              ))}
            </fieldset>
          </div>
          <footer className="flex justify-end gap-2 border-t border-[var(--gh-border)] px-4 py-3">
            <button className="gh-btn" onClick={() => setOpen(false)}>
              Cancel
            </button>
            <button
              className="gh-btn gh-btn-primary"
              disabled={!ready}
              onClick={async () => {
                if (await onSubmit()) setOpen(false);
              }}
            >
              Submit review
            </button>
          </footer>
        </div>
      )}
    </div>
  );
}
