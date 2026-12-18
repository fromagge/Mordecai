import { useState } from "react";
import { cn } from "@/lib/util";

export function PatchView({ patch }: { patch: string }) {
  return (
    <pre
      className={
        "overflow-x-auto rounded-md border border-line bg-black/30 p-2 " +
        "font-mono text-xs leading-5"
      }
    >
      {patch.split("\n").map((text, index) => (
        <div
          key={index}
          className={cn(
            text.startsWith("***")
              ? "font-semibold text-ink"
              : text.startsWith("+")
                ? "bg-ok/40 text-ok"
                : text.startsWith("-")
                  ? "bg-err/40 text-err"
                  : text.startsWith("@@")
                    ? "text-info"
                    : "text-ink-2",
          )}
        >
          {text || " "}
        </div>
      ))}
    </pre>
  );
}
export const SUBAGENT = new Set(["Task", "Agent"]);
export const DIFFY = new Set(["Edit", "MultiEdit", "Write", "ApplyPatch"]);
const MAX_LINES = 200;
export function Output({ text, error }: { text: string; error?: boolean }) {
  const [all, setAll] = useState(false);
  const lines = text.split("\n");
  const cut = !all && lines.length > MAX_LINES;
  return (
    <div>
      <pre
        className={cn(
          "max-h-80 overflow-auto whitespace-pre-wrap break-words rounded-md border " +
            "bg-black/30 px-2.5 py-2 font-mono text-xs leading-5",
          error ? "border-err/60 text-err" : "border-line text-ink-2",
        )}
      >
        {cut ? lines.slice(0, MAX_LINES).join("\n") : text}
      </pre>
      {lines.length > MAX_LINES && (
        <button className="mt-1 text-2xs text-ink-3 hover:text-white" onClick={() => setAll(!all)}>
          {all ? "Show less" : `Show all (${lines.length} lines)`}
        </button>
      )}
    </div>
  );
}
export const box =
  "whitespace-pre-wrap break-words rounded-md border border-line bg-black/30 px-2.5 py-2 " +
  "font-mono text-xs leading-5 text-ink-2";
