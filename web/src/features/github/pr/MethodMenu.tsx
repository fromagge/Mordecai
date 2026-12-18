import { useState } from "react";
import { Check, ChevronDown } from "lucide-react";
import { cn } from "@/lib/util";

export function MethodMenu({
  methods,
  chosen,
  label,
  onPick,
  disabled,
  primary,
}: {
  methods: string[];
  chosen: string;
  label: (text: string) => string;
  onPick: (text: string) => void;
  disabled: boolean;
  primary: boolean;
}) {
  const [open, setOpen] = useState(false);
  return (
    <div className="relative">
      <button
        className={cn(
          "flex h-8 w-8 items-center justify-center border-l",
          primary
            ? "border-black/30 bg-[var(--gh-open-bg)] text-white hover:bg-[#29903b]"
            : "border-[var(--gh-border)] bg-[#212830] text-[var(--gh-muted)] " +
                "hover:text-[var(--gh-fg)]",
        )}
        aria-label="Select merge method"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen(!open)}
      >
        <ChevronDown size={14} />
      </button>
      {open && (
        <ul
          role="menu"
          className={
            "absolute left-0 top-full z-30 mt-1 w-80 overflow-hidden rounded-md border " +
            "border-[var(--gh-border)] bg-[var(--gh-subtle)] shadow-pop"
          }
        >
          {methods.map((method) => (
            <li key={method}>
              <button
                role="menuitemradio"
                aria-checked={method === chosen}
                className={
                  "flex w-full items-start gap-2 px-3 py-2 text-left text-xs " +
                  "hover:bg-white/[0.06]"
                }
                onClick={() => {
                  onPick(method);
                  setOpen(false);
                }}
              >
                <span className="w-4 pt-0.5">{method === chosen && <Check size={13} />}</span>
                <span>
                  <strong className="block text-[var(--gh-fg)]">
                    {method === "merge" ? "Create a merge commit" : label(method)}
                  </strong>
                  <span className="text-[var(--gh-muted)]">
                    {method === "merge"
                      ? "All commits from this branch will be added to the base branch via a " +
                        "merge commit."
                      : method === "squash"
                        ? "The commits from this branch will be combined into one commit in " +
                          "the base branch."
                        : "The commits from this branch will be rebased and added to the base " +
                          "branch."}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
