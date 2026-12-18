import {
  Children,
  cloneElement,
  isValidElement,
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
} from "react";
import { ArrowDown, ArrowUp, ChevronDown, Search, X } from "lucide-react";
import { cn } from "@/lib/util";

// Markdown tables: click a header to sort (asc, desc, off). Longer tables get a toolbar to filter
// rows and group them by a column with repeated values, like the Jira list.
// Rows keep their rendered markdown; sort and filter keys come from each cell's plain text.

const hastText = (value: any): string =>
  value?.type === "text" ? value.value : (value?.children ?? []).map(hastText).join("");
const elems = (value: any, tag: string): any[] =>
  (value?.children ?? []).filter((c: any) => c.type === "element" && c.tagName === tag);

const UNITS: Record<string, number> = { k: 1e3, m: 1e6, b: 1e9 };
// A cell's number, only when the cell leads with one: "3.5M" -> 3500000, "~$2,000-2,500" -> 2000,
// "~45 t/s" -> 45. Names that merely contain digits ("Arc Pro B50") stay text.
export function cellNumber(text: string): number | null {
  const m = text
    .replace(/(\d),(?=\d{3}\b)/g, "$1")
    .match(/^[\s~≈<>$€£+]*(-?\d+(?:\.\d+)?)\s*([kmb](?![a-z]))?/i);
  if (!m) return null;
  return parseFloat(m[1]) * (m[2] ? UNITS[m[2].toLowerCase()] : 1);
}

// Numbers sort numerically and text alphabetically; in a column that has numbers, cells without
// one ("can't fit", "—") stay at the bottom whichever way it is sorted.
export function compareCells(a: string, b: string, dir: 1 | -1 = 1): number {
  const na = cellNumber(a);
  const nb = cellNumber(b);
  if (na !== null && nb === null) return -1;
  if (na === null && nb !== null) return 1;
  if (na !== null && nb !== null && na !== nb) return dir * (na - nb);
  return dir * a.localeCompare(b, undefined, { numeric: true, sensitivity: "base" });
}

const TOOLBAR_MIN_ROWS = 4;
// Cells this short never wrap, so "Arc Pro B50" doesn't stack one word per line.
const NOWRAP_CHARS = 24;
// Columns of long prose ("Note") make poor groups even when values repeat.
const GROUP_MAX_CHARS = 32;

const kids = (el: ReactElement<any> | undefined) =>
  el ? (Children.toArray(el.props.children).filter(isValidElement) as ReactElement<any>[]) : [];

// Columns worth grouping by: values repeat enough to fold rows (at most 60% as many groups as
// rows), and not every row shares one value.
export function groupableColumns(keys: string[][], cols: number): number[] {
  const out: number[] = [];
  for (let col = 0; col < cols; col++) {
    const values = keys.map((r) => r[col] ?? "");
    const distinct = new Set(values).size;
    const long = values.some((v) => v.length > GROUP_MAX_CHARS);
    if (
      !long &&
      distinct >= 2 &&
      distinct < values.length &&
      distinct <= Math.ceil(values.length * 0.6)
    )
      out.push(col);
  }
  return out;
}

export default function SortableTable({ node, children }: { node?: any; children?: ReactNode }) {
  const [sort, setSort] = useState<{ col: number; dir: 1 | -1 } | null>(null);
  const [query, setQuery] = useState("");
  const [groupCol, setGroupCol] = useState<number | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const scroller = useRef<HTMLDivElement>(null);
  // Fade whichever edge has more columns past it, so a clipped table reads as scrollable.
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const mark = () => {
      el.dataset.left = String(el.scrollLeft > 1);
      el.dataset.right = String(el.scrollLeft + el.clientWidth < el.scrollWidth - 1);
    };
    mark();
    el.addEventListener("scroll", mark, { passive: true });
    const ro = new ResizeObserver(mark);
    ro.observe(el);
    return () => {
      el.removeEventListener("scroll", mark);
      ro.disconnect();
    };
  }, []);

  const parts = Children.toArray(children).filter(isValidElement) as ReactElement<any>[];
  const head = parts.find((p) => p.type === "thead");
  const body = parts.find((p) => p.type === "tbody");
  const ths = kids(kids(head)[0]);
  const rows = kids(body);

  const hastBody = elems(node, "tbody")[0];
  const hastHead = elems(node, "thead")[0];
  const keys = useMemo(
    () =>
      elems(hastBody, "tr").map((tr: any) =>
        [...elems(tr, "td"), ...elems(tr, "th")].map((c: any) => hastText(c).trim()),
      ),
    [hastBody],
  );
  const names = useMemo(
    () => elems(elems(hastHead, "tr")[0], "th").map((c: any) => hastText(c).trim()),
    [hastHead],
  );
  // Columns that are mostly numbers line up on the right, like figures in a ledger.
  const numeric = useMemo(
    () =>
      ths.map((_, col) => {
        const cells = keys.map((r) => r[col] ?? "").filter((t) => t && t !== "—" && t !== "-");
        const nums = cells.filter((t) => cellNumber(t) !== null).length;
        return cells.length > 0 && nums / cells.length >= 0.6;
      }),
    [keys, ths.length],
  );
  const groupable = useMemo(() => groupableColumns(keys, ths.length), [keys, ths.length]);

  const panel = "md-sheet not-prose my-3";
  if (!head || ths.length === 0 || keys.length !== rows.length) {
    return (
      <div className={panel}>
        <div ref={scroller} className="md-sheet-scroll">
          <table className="md-table">{children}</table>
        </div>
      </div>
    );
  }

  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  let order = rows.map((_, i) => i);
  if (terms.length) {
    order = order.filter((i) => {
      const text = keys[i].join(" ").toLowerCase();
      return terms.every((t) => text.includes(t));
    });
  }
  if (sort) {
    order = [...order].sort(
      (a, b) => compareCells(keys[a][sort.col] ?? "", keys[b][sort.col] ?? "", sort.dir) || a - b,
    );
  }

  // Groups keep the row order above; the groups themselves read low to high, or follow the sort
  // when it is on the grouped column.
  let groups: [string | null, number[]][] = [[null, order]];
  if (groupCol !== null) {
    const byKey = new Map<string, number[]>();
    for (const i of order) {
      const k = keys[i][groupCol] || "—";
      byKey.set(k, [...(byKey.get(k) ?? []), i]);
    }
    const dir = sort?.col === groupCol ? sort.dir : 1;
    groups = [...byKey].sort(([a], [b]) => compareCells(a, b, dir));
  }

  const cycle = (col: number) =>
    setSort((s) => (s?.col !== col ? { col, dir: 1 } : s.dir === 1 ? { col, dir: -1 } : null));
  const toggle = (k: string) =>
    setCollapsed((c) => {
      const next = new Set(c);
      if (!next.delete(k)) next.add(k);
      return next;
    });
  const cellClass = (col: number, text: string) =>
    cn(
      numeric[col] && "md-num",
      text.length <= NOWRAP_CHARS && "md-nw",
      sort?.col === col && "md-sorted",
      groupCol === col && "md-grouped",
    );
  const filtering = terms.length > 0;
  const toolbar = rows.length >= TOOLBAR_MIN_ROWS;

  return (
    <div className={panel}>
      {toolbar && (
        <div className="md-sheet-bar">
          <label className="md-sheet-search">
            <Search size={13} aria-hidden className="shrink-0" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              onKeyDown={(e) => e.key === "Escape" && setQuery("")}
              placeholder={`Filter ${rows.length} rows…`}
              aria-label="Filter rows"
              className="md-table-filter"
            />
            {filtering && (
              <button
                type="button"
                aria-label="Clear filter"
                onClick={() => setQuery("")}
                className="md-sheet-clear"
              >
                <X size={12} />
              </button>
            )}
          </label>
          {filtering && (
            <span className="md-sheet-count" aria-live="polite">
              {order.length} of {rows.length}
            </span>
          )}
          {groupable.length > 0 && (
            <label className="md-sheet-group">
              <span className="max-md:hidden">Group by</span>
              <select
                aria-label="Group by"
                value={groupCol ?? ""}
                onChange={(e) => {
                  setGroupCol(e.target.value === "" ? null : Number(e.target.value));
                  setCollapsed(new Set());
                }}
                className="md-group-select"
              >
                <option value="">None</option>
                {groupable.map((col) => (
                  <option key={col} value={col}>
                    {names[col] || `Column ${col + 1}`}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      )}
      <div ref={scroller} className="md-sheet-scroll">
        <table className="md-table">
          <thead>
            <tr>
              {ths.map((th, col) => {
                const active = sort?.col === col;
                const Arrow = active && sort.dir === -1 ? ArrowDown : ArrowUp;
                return (
                  <th
                    key={col}
                    style={th.props.style}
                    tabIndex={0}
                    aria-sort={!active ? "none" : sort.dir === 1 ? "ascending" : "descending"}
                    title={!active ? "Sort" : sort.dir === 1 ? "Sort descending" : "Clear sort"}
                    onClick={() => cycle(col)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" || e.key === " ") {
                        e.preventDefault();
                        cycle(col);
                      }
                    }}
                    className={cn("md-th-sort", cellClass(col, ""), "md-nw")}
                  >
                    <span className="md-th-label">
                      {th.props.children}
                      <Arrow size={11} aria-hidden className="md-th-arrow" />
                    </span>
                  </th>
                );
              })}
            </tr>
          </thead>
          <tbody>
            {groups.map(([name, items]) => {
              const shut = name !== null && collapsed.has(name);
              return (
                <Fragment key={name ?? ""}>
                  {name !== null && (
                    <tr className="md-group">
                      <td colSpan={ths.length}>
                        <button
                          type="button"
                          aria-expanded={!shut}
                          onClick={() => toggle(name)}
                          className="md-group-toggle"
                        >
                          <ChevronDown
                            size={13}
                            aria-hidden
                            className={cn("md-group-chevron", shut && "-rotate-90")}
                          />
                          <span className="md-group-name">{name}</span>
                          <span className="md-group-count">{items.length}</span>
                        </button>
                      </td>
                    </tr>
                  )}
                  {!shut &&
                    items.map((i) =>
                      cloneElement(
                        rows[i],
                        { key: i },
                        kids(rows[i]).map((cell, col) =>
                          cloneElement(cell, {
                            key: col,
                            className: cn(cell.props.className, cellClass(col, keys[i][col] ?? "")),
                          }),
                        ),
                      ),
                    )}
                </Fragment>
              );
            })}
            {order.length === 0 && (
              <tr>
                <td colSpan={ths.length} className="md-empty">
                  No rows match “{query.trim()}”.{" "}
                  <button type="button" onClick={() => setQuery("")} className="md-empty-clear">
                    Clear filter
                  </button>
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>
    </div>
  );
}
