import { useMemo } from "react";
import { diffLines } from "diff";

export default function DiffView({
  oldText,
  newText,
  path,
}: {
  oldText: string;
  newText: string;
  path?: string;
}) {
  const rows = useMemo(() => {
    const out: { t: "+" | "-" | " "; s: string }[] = [];
    for (const part of diffLines(oldText, newText)) {
      const lines = part.value.replace(/\n$/, "").split("\n");
      for (const text of lines)
        out.push({ t: part.added ? "+" : part.removed ? "-" : " ", s: text });
    }
    return out;
  }, [oldText, newText]);
  const adds = rows.filter((row) => row.t === "+").length;
  const dels = rows.filter((row) => row.t === "-").length;
  return (
    <div
      className={
        "overflow-hidden rounded-md border border-line-strong bg-canvas " +
        "font-mono text-sm leading-5"
      }
    >
      {path && (
        <div className="flex justify-between border-b border-line bg-raised px-3 py-1 text-ink-2">
          <span className="truncate">{path}</span>
          <span>
            <span className="text-ok">+{adds}</span> <span className="text-err">-{dels}</span>
          </span>
        </div>
      )}
      <div className="max-h-96 overflow-auto">
        {rows.map((row, i) => (
          <div
            key={i}
            className={
              row.t === "+"
                ? "bg-ok/50 text-ok"
                : row.t === "-"
                  ? "bg-err/50 text-err"
                  : "text-ink-2"
            }
          >
            <span className="inline-block w-5 select-none text-center opacity-60">
              {row.t === " " ? "" : row.t}
            </span>
            <span className="whitespace-pre">{row.s}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
