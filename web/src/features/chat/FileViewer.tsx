import { useEffect, useMemo, useState } from "react";
import { Download, FileSpreadsheet, FileText, Loader2, X } from "lucide-react";
import { Modal } from "@/components/ui/Dialogs";

// Quick in-app look at CSV/TSV and PDF files (attachments and files agents share),
// without downloading them first.
export const viewable = (name: string, mediaType?: string) =>
  /\.(csv|tsv)$/i.test(name) || /csv|tab-separated/.test(mediaType ?? "")
    ? "csv"
    : /\.pdf$/i.test(name) || mediaType === "application/pdf"
      ? "pdf"
      : undefined;

const MAX_ROWS = 2000;

export function parseCsv(text: string): string[][] {
  const first = text.slice(0, text.indexOf("\n") >>> 0 || text.length);
  const sep = [",", ";", "\t"].reduce(
    (best, text) => (first.split(text).length > first.split(best).length ? text : best),
    ",",
  );
  const rows: string[][] = [];
  let row: string[] = [],
    cell = "",
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const textItem = text[i];
    if (quoted) {
      if (textItem === '"' && text[i + 1] === '"') {
        cell += '"';
        i++;
      } else if (textItem === '"') quoted = false;
      else cell += textItem;
    } else if (textItem === '"' && cell === "") quoted = true;
    else if (textItem === sep) {
      row.push(cell);
      cell = "";
    } else if (textItem === "\n" || textItem === "\r") {
      if (textItem === "\r" && text[i + 1] === "\n") i++;
      row.push(cell);
      cell = "";
      rows.push(row);
      row = [];
      if (rows.length > MAX_ROWS) break;
    } else cell += textItem;
  }
  if (cell !== "" || row.length) {
    row.push(cell);
    rows.push(row);
  }
  return rows;
}

export function FileViewer({
  name,
  href,
  kind,
  onClose,
}: {
  name: string;
  href: string;
  kind: "csv" | "pdf";
  onClose: () => void;
}) {
  const [rows, setRows] = useState<string[][] | null>(null);
  const [pdf, setPdf] = useState<string>();
  const [err, setErr] = useState("");
  useEffect(() => {
    let url: string | undefined,
      live = true;
    fetch(href)
      .then((response) =>
        response.ok ? response.blob() : Promise.reject(new Error(`HTTP ${response.status}`)),
      )
      .then(async (blob) => {
        if (!live) return;
        if (kind === "pdf") {
          url = URL.createObjectURL(new Blob([blob], { type: "application/pdf" }));
          setPdf(url);
        } else setRows(parseCsv(await blob.text()));
      })
      .catch((value) => live && setErr(String(value?.message ?? value)));
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
  }, [href, kind]);
  const width = useMemo(
    () => (rows ? Math.max(0, ...rows.slice(0, 50).map((row) => row.length)) : 0),
    [rows],
  );
  const Icon = kind === "csv" ? FileSpreadsheet : FileText;
  return (
    <Modal label={`View ${name}`} onClose={onClose} width={1100}>
      <div className="flex h-[min(80vh,52rem)] flex-col">
        <header className="flex items-center gap-2 border-b border-line px-4 py-2.5">
          <Icon size={16} className="shrink-0 text-ink-3" />
          <span className="min-w-0 flex-1 truncate text-sm font-medium text-ink" title={name}>
            {name}
          </span>
          {rows && (
            <span className="shrink-0 text-2xs text-ink-3">
              {rows.length > MAX_ROWS
                ? `First ${MAX_ROWS} rows`
                : `${Math.max(0, rows.length - 1)} rows`}{" "}
              · {width} columns
            </span>
          )}
          <a className="btn btn-sm" href={href} download={name}>
            <Download size={13} />
            Download
          </a>
          <button className="icon-btn" aria-label="Close viewer" onClick={onClose}>
            <X size={15} />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-auto">
          {err ? (
            <p role="alert" className="p-4 text-sm text-err">
              Couldn't open the file: {err}
            </p>
          ) : kind === "pdf" ? (
            pdf ? (
              <iframe title={name} src={pdf} className="h-full w-full border-0 bg-white" />
            ) : (
              <Loading />
            )
          ) : !rows ? (
            <Loading />
          ) : !rows.length ? (
            <p className="p-4 text-sm text-ink-3">The file is empty.</p>
          ) : (
            <table className="min-w-full border-collapse font-mono text-2xs">
              <thead className="sticky top-0 z-10 bg-overlay">
                <tr>
                  <th
                    className={
                      "border-b border-r border-line px-2 py-1.5 text-right font-normal " +
                      "text-ink-4"
                    }
                  >
                    #
                  </th>
                  {Array.from({ length: width }, (_, i) => (
                    <th
                      key={i}
                      className={
                        "whitespace-nowrap border-b border-r border-line px-2 py-1.5 text-left " +
                        "font-semibold text-ink"
                      }
                    >
                      {rows[0][i] ?? ""}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {rows.slice(1, MAX_ROWS + 1).map((row, i) => (
                  <tr key={i} className="odd:bg-white/[0.02] hover:bg-accent/[0.08]">
                    <td className="border-r border-line px-2 py-1 text-right text-ink-4">
                      {i + 1}
                    </td>
                    {Array.from({ length: width }, (_, j) => (
                      <td
                        key={j}
                        className={
                          "max-w-[24rem] truncate whitespace-nowrap border-r border-line px-2 " +
                          "py-1 text-ink-2"
                        }
                        title={row[j]}
                      >
                        {row[j] ?? ""}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      </div>
    </Modal>
  );
}

function Loading() {
  return (
    <div className="flex h-full items-center justify-center gap-2 text-xs text-ink-3">
      <Loader2 size={14} className="animate-spin" />
      Loading…
    </div>
  );
}
