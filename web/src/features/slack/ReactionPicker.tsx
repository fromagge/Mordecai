import { useContext, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { SmilePlus } from "lucide-react";
import { cn } from "@/lib/util";
import { Emoji, EmojiCtx, findEmoji } from "@/features/slack/emoji";

/** Slack's most used reactions, shown first. */
export const QUICK_REACTIONS = [
  "white_check_mark",
  "eyes",
  "+1",
  "raised_hands",
  "pray",
  "tada",
  "joy",
  "heart",
];

/** A smiley button that opens quick reactions plus a search over every emoji. */
export default function ReactionPicker({
  onPick,
  className,
  label = "Add reaction",
}: {
  onPick: (name: string) => void;
  className?: string;
  label?: string;
}) {
  const custom = useContext(EmojiCtx);
  const [open, setOpen] = useState(false);
  const [text, setQ] = useState("");
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const [at, setAt] = useState<{ left: number; top?: number; bottom?: number } | null>(null);
  useEffect(() => {
    if (!open) return;
    const close = (event: MouseEvent) => {
      if (
        !box.current?.contains(event.target as Node) &&
        !btn.current?.contains(event.target as Node)
      )
        setOpen(false);
    };
    const esc = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", esc, true);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", esc, true);
    };
  }, [open]);
  const pick = (text: string) => {
    onPick(text);
    setOpen(false);
    setQ("");
  };
  const found = findEmoji(text, custom);
  // Floats above everything (scroll areas and toolbars would clip it), below the button or above
  // it near the bottom.
  const toggle = () => {
    const boundingClientRect = btn.current?.getBoundingClientRect();
    if (!boundingClientRect) return;
    const left = Math.max(8, Math.min(boundingClientRect.right - 256, window.innerWidth - 264));
    setAt(
      window.innerHeight - boundingClientRect.bottom > 300
        ? { left, top: boundingClientRect.bottom + 4 }
        : { left, bottom: window.innerHeight - boundingClientRect.top + 4 },
    );
    setOpen(!open);
  };
  return (
    <span className="inline-flex">
      <button
        ref={btn}
        type="button"
        title={label}
        aria-label={label}
        aria-expanded={open}
        className={className ?? "icon-btn h-7 w-7"}
        onClick={toggle}
      >
        <SmilePlus size={15} />
      </button>
      {open &&
        at &&
        createPortal(
          <div
            ref={box}
            role="dialog"
            aria-label="Pick a reaction"
            style={at}
            className="fixed z-[60] w-64 rounded-lg border border-line bg-panel p-2 shadow-pop"
          >
            <div className="flex flex-wrap gap-0.5">
              {QUICK_REACTIONS.map((text) => (
                <button
                  key={text}
                  type="button"
                  aria-label={`React with :${text}:`}
                  className={
                    "flex h-8 w-8 items-center justify-center rounded-md text-lg " +
                    "hover:bg-[var(--sk-tint)]"
                  }
                  onClick={() => pick(text)}
                >
                  <Emoji name={text} className="h-6 w-6 object-contain" />
                </button>
              ))}
            </div>
            <input
              autoFocus
              className="input mt-2 h-8 text-xs"
              placeholder="Search emoji"
              aria-label="Search emoji"
              value={text}
              onChange={(event) => setQ(event.target.value)}
              onKeyDown={(event) => {
                if (
                  event.key === "Enter" &&
                  !event.nativeEvent.isComposing &&
                  event.nativeEvent.keyCode !== 229 &&
                  found[0]
                )
                  pick(found[0]);
              }}
            />
            {text && (
              <div
                className={cn(
                  "mt-1 grid max-h-40 grid-cols-8 gap-0.5 overflow-y-auto",
                  !found.length && "hidden",
                )}
              >
                {found.map((text) => (
                  <button
                    key={text}
                    type="button"
                    title={`:${text}:`}
                    aria-label={`React with :${text}:`}
                    className={
                      "flex h-7 w-7 items-center justify-center rounded-md text-base " +
                      "hover:bg-[var(--sk-tint)]"
                    }
                    onClick={() => pick(text)}
                  >
                    <Emoji name={text} className="h-5 w-5 object-contain" />
                  </button>
                ))}
              </div>
            )}
            {text && !found.length && (
              <div className="mt-1 px-1 text-2xs text-zinc-500">No emoji named “{text}”.</div>
            )}
          </div>,
          document.body,
        )}
    </span>
  );
}
