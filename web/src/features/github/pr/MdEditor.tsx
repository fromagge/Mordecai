import { useState } from "react";
import { cn } from "@/lib/util";
import GhMarkdown from "@/features/github/GhMarkdown";

// GitHub's markdown box: Write / Preview tabs over a textarea.
export function MdEditor({
  label,
  value,
  onChange,
  placeholder,
  autoFocus,
}: {
  label: string;
  value: string;
  onChange: (text: string) => void;
  placeholder: string;
  autoFocus?: boolean;
}) {
  const [preview, setPreview] = useState(false);
  return (
    <div className="overflow-hidden rounded-md border border-[var(--gh-border)] bg-[var(--gh-bg)]">
      <div
        role="tablist"
        className={
          "flex border-b border-[var(--gh-border)] " + "bg-[var(--gh-subtle)] px-2 pt-2 text-base"
        }
      >
        {(["Write", "Preview"] as const).map((kind) => (
          <button
            key={kind}
            role="tab"
            aria-selected={preview === (kind === "Preview")}
            onClick={() => setPreview(kind === "Preview")}
            className={cn(
              "-mb-px rounded-t-md border px-4 py-2",
              preview === (kind === "Preview")
                ? "border-[var(--gh-border)] border-b-[var(--gh-bg)] bg-[var(--gh-bg)] " +
                    "text-[var(--gh-fg)]"
                : "border-transparent text-[var(--gh-muted)] hover:text-[var(--gh-fg)]",
            )}
          >
            {kind}
          </button>
        ))}
      </div>
      <div className="p-2">
        {preview ? (
          <div className="min-h-[7.5rem] px-2 py-1">
            {value.trim() ? (
              <GhMarkdown text={value} />
            ) : (
              <p className="text-[var(--gh-muted)]">Nothing to preview</p>
            )}
          </div>
        ) : (
          <textarea
            aria-label={label}
            autoFocus={autoFocus}
            className={
              "block min-h-[7.5rem] w-full resize-y rounded-md border border-[var(--gh-border)] " +
              "bg-[var(--gh-bg)] p-2 text-base text-[var(--gh-fg)] outline-none " +
              "placeholder:text-[var(--gh-muted)] focus:border-[var(--gh-accent)] " +
              "focus:shadow-[inset_0_0_0_1px_var(--gh-accent)]"
            }
            value={value}
            onChange={(event) => onChange(event.target.value)}
            maxLength={65536}
            placeholder={placeholder}
          />
        )}
      </div>
    </div>
  );
}
