import { Fragment } from "react";
import { cn } from "@/lib/util";

// Strips markdown syntax so agent-written notes read as plain sentences. Inline
// code keeps a monospace face but no chip; everything else becomes text.
export function plain(text: string): string {
  return text
    .replace(/```[^\n]*\n?/g, "")
    .replace(/^\s{0,3}#{1,6}\s+/gm, "")
    .replace(/^\s{0,3}>\s?/gm, "")
    .replace(/^(\s*)[-*+]\s+/gm, "$1")
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/(\*\*|__)(.+?)\1/g, "$2")
    .replace(/(^|[^\w*])[*_]([^*_\n]+)[*_](?=[^\w*]|$)/g, "$1$2")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

export default function PlainText({ text, className }: { text: string; className?: string }) {
  const parts = plain(text).split(/(`[^`\n]+`)/);
  return (
    <p className={cn("whitespace-pre-line break-words", className)}>
      {parts.map((part, i) =>
        part.length > 2 && part.startsWith("`") && part.endsWith("`") ? (
          <code key={i} className="font-mono text-[0.92em] text-ink">
            {part.slice(1, -1)}
          </code>
        ) : (
          <Fragment key={i}>{part}</Fragment>
        ),
      )}
    </p>
  );
}
