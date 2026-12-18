import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { Loader2, Search } from "lucide-react";
import { api } from "@/api/client";
import { load, save } from "@/lib/util";
import { type DiffThread, type PrFile } from "./diff/diffParse";
import { buildTree, Tree } from "./diff/FileTree";
import { DiffStat } from "./diff/DiffStat";
import { FileCard } from "./diff/FileCard";

// GitHub's Files changed tab: file tree on the left, one diff card per file, review threads inline.
export default function FilesChanged({
  nodeId,
  url,
  repo,
  headOid,
  base,
  summary,
  threads,
  actions,
}: {
  nodeId: string;
  url: string;
  repo: string;
  headOid: string;
  base: string;
  summary: { path: string; additions: number; deletions: number; changeType: string }[];
  threads: DiffThread[];
  actions?: ReactNode; // toolbar controls on the right, like GitHub's "Submit review"
}) {
  const [files, setFiles] = useState<PrFile[] | null>(null);
  const [omitted, setOmitted] = useState(false);
  const [error, setError] = useState("");
  const [filter, setFilter] = useState("");
  const [closedDirs, setClosedDirs] = useState<Set<string>>(new Set());
  const viewedKey = `sw.gh.viewed.${url}`;
  const [viewed, setViewedState] = useState<Set<string>>(
    () => new Set(load<string[]>(viewedKey, [])),
  );
  const [collapsed, setCollapsed] = useState<Set<string>>(() => new Set(viewed));
  const list = useRef<HTMLDivElement>(null);
  useEffect(() => {
    let live = true;
    setFiles(null);
    setError("");
    api
      .rpc<{ files: PrFile[]; omitted?: boolean }>(nodeId, "github.pr_files", { url })
      .then((data) => {
        if (live) {
          setFiles(data.files);
          setOmitted(!!data.omitted);
        }
      })
      .catch((value) => {
        if (live) setError(String(value?.message ?? value));
      });
    return () => {
      live = false;
    };
  }, [nodeId, url]);
  const setViewed = (path: string, flag: boolean) => {
    const next = new Set(viewed);
    if (flag) next.add(path);
    else next.delete(path);
    setViewedState(next);
    save(viewedKey, [...next]);
    setCollapsed((uniqueItems) => {
      const uniqueItemsItem = new Set(uniqueItems);
      if (flag) uniqueItemsItem.add(path);
      else uniqueItemsItem.delete(path);
      return uniqueItemsItem;
    });
  };
  const all: PrFile[] =
    files ??
    summary.map((data) => ({
      path: data.path,
      additions: data.additions,
      deletions: data.deletions,
      status:
        data.changeType === "ADDED"
          ? "added"
          : data.changeType === "DELETED"
            ? "removed"
            : data.changeType === "RENAMED"
              ? "renamed"
              : "modified",
    }));
  const toLowerCaseItem = filter.trim().toLowerCase();
  const shown = toLowerCaseItem
    ? all.filter((prFile) => prFile.path.toLowerCase().includes(toLowerCaseItem))
    : all;
  const tree = useMemo(() => buildTree(shown), [shown]);
  const blob = (prFile: PrFile) =>
    `https://github.com/${repo}/blob/` +
    `${encodeURIComponent(prFile.status === "removed" ? base : headOid)}/` +
    `${prFile.path.split("/").map(encodeURIComponent).join("/")}`;
  const pick = (path: string) => {
    setCollapsed((uniqueItems) => {
      const uniqueItemsItem = new Set(uniqueItems);
      uniqueItemsItem.delete(path);
      return uniqueItemsItem;
    });
    requestAnimationFrame(() =>
      document.getElementById(`diff-${path}`)?.scrollIntoView({ block: "start" }),
    );
  };
  const add = all.reduce((total, prFile) => total + prFile.additions, 0),
    del = all.reduce((total, prFile) => total + prFile.deletions, 0);
  return (
    <div className="flex gap-4">
      <aside
        className="sticky top-0 w-64 shrink-0 self-start max-lg:hidden"
        aria-label="Changed files"
      >
        <label className="gh-input mb-2 flex items-center gap-2">
          <Search size={13} className="text-[var(--gh-muted)]" />
          <input
            aria-label="Filter changed files"
            placeholder="Filter files…"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            className="min-w-0 flex-1 bg-transparent outline-none"
          />
        </label>
        <nav className="max-h-[calc(100dvh-14rem)] overflow-y-auto pr-1">
          <Tree
            nodes={tree}
            depth={0}
            closed={closedDirs}
            toggle={(text) =>
              setClosedDirs((uniqueItems) => {
                const uniqueItemsItem = new Set(uniqueItems);
                if (uniqueItemsItem.has(text)) uniqueItemsItem.delete(text);
                else uniqueItemsItem.add(text);
                return uniqueItemsItem;
              })
            }
            onPick={pick}
            viewed={viewed}
          />
        </nav>
      </aside>
      <div ref={list} className="min-w-0 flex-1">
        <div className="mb-3 flex flex-wrap items-center gap-3 text-xs text-[var(--gh-muted)]">
          <span>
            {all.length} file{all.length === 1 ? "" : "s"} changed
          </span>
          <DiffStat add={add} del={del} />
          <span className="flex-1" />
          <span>
            {viewed.size} / {all.length} viewed
          </span>
          <span className="flex h-2 w-24 overflow-hidden rounded-full bg-[#656c7633]">
            <span
              className="bg-[var(--gh-accent)]"
              style={{ width: `${all.length ? (100 * viewed.size) / all.length : 0}%` }}
            />
          </span>
          <button
            className="gh-btn !h-7 !px-2 !text-xs"
            onClick={() =>
              setCollapsed(collapsed.size ? new Set() : new Set(all.map((prFile) => prFile.path)))
            }
          >
            {collapsed.size ? "Expand all" : "Collapse all"}
          </button>
          {actions}
        </div>
        {error && (
          <p
            role="alert"
            className={
              "mb-3 rounded-md border border-[var(--gh-closed)]/40 bg-[var(--gh-closed)]/10 p-3 " +
              "text-xs text-[#ffa198]"
            }
          >
            Couldn't load the diffs: {error}
          </p>
        )}
        {omitted && (
          <p className="mb-3 text-xs text-[#d29922]">
            Some files are too large to show here; open them on GitHub.
          </p>
        )}
        {!files && !error && (
          <p className="mb-3 flex items-center gap-2 text-xs text-[var(--gh-muted)]">
            <Loader2 size={13} className="animate-spin" />
            Loading diffs…
          </p>
        )}
        <label className="gh-input mb-3 flex items-center gap-2 lg:hidden">
          <Search size={13} className="text-[var(--gh-muted)]" />
          <input
            aria-label="Filter changed files"
            placeholder="Filter files…"
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            className="min-w-0 flex-1 bg-transparent outline-none"
          />
        </label>
        {shown.map((prFileItem) => (
          <FileCard
            key={prFileItem.path}
            prFile={prFileItem}
            threads={threads.filter((thread) => thread.path === prFileItem.path)}
            blob={blob(prFileItem)}
            viewed={viewed.has(prFileItem.path)}
            onViewed={(flag) => setViewed(prFileItem.path, flag)}
            open={!collapsed.has(prFileItem.path) && !!files}
            onOpen={(flag) =>
              setCollapsed((uniqueItems) => {
                const uniqueItemsItem = new Set(uniqueItems);
                if (flag) uniqueItemsItem.delete(prFileItem.path);
                else uniqueItemsItem.add(prFileItem.path);
                return uniqueItemsItem;
              })
            }
          />
        ))}
      </div>
    </div>
  );
}
