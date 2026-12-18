import { useCallback, useEffect, useMemo, useState } from "react";
import { ArrowLeft, ListChecks, Loader2, RefreshCw, Search, X } from "lucide-react";
import { api } from "@/api/client";
import { cn, load, save } from "@/lib/util";
import {
  filterPrItems,
  optionColor,
  prColumns,
  prContextText,
  statusOptions,
  toPrItem,
  type ListRow,
  type PrItem,
  type SelectOpt,
  type SlackListPage,
} from "@/features/slack/slackList";
import { SlackIcon } from "@/components/ui/BrandIcons";
import { agoFromEpochSeconds } from "@/lib/format/time";
import {
  type Saved,
  slackMe,
  PrName,
  StatusPill,
  CheckMark,
  Initials,
  PrLinks,
} from "@/features/slack/prCells";
import { PrDrawer } from "@/features/slack/PrDrawer";
import { useStore } from "@/store/storeContext";
import { Empty } from "@/components/ui/layout";

export default function PrList({
  nodeId,
  projectId,
  list,
  mobile,
  onBack,
}: {
  nodeId: string;
  projectId: string;
  list: { id: string; label: string };
  mobile: boolean;
  onBack?: () => void;
}) {
  const store = useStore();
  const [page, setPage] = useState<SlackListPage | null>(null);
  const [err, setErr] = useState("");
  const [more, setMore] = useState(false);
  const saved = load<Saved>(`sw.slacklist.${list.id}`, { status: "", mine: false });
  const [status, setStatus] = useState(saved.status);
  const [mine, setMine] = useState(saved.mine);
  const [textItem, setQ] = useState("");
  const [me, setMe] = useState<string[] | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  useEffect(() => save(`sw.slacklist.${list.id}`, { status, mine }), [list.id, status, mine]);

  const fetchPage = useCallback(
    (cursor?: string, fresh = false) =>
      api.rpc<SlackListPage>(
        nodeId,
        "slack.list",
        { channel: list.id, limit: 100, ...(cursor ? { cursor } : {}) },
        { fresh },
      ),
    [nodeId, list.id],
  );
  const reload = useCallback(
    (fresh = false) => {
      setErr("");
      setPage(null);
      fetchPage(undefined, fresh)
        .then(setPage)
        .catch((value) => setErr(String(value?.message ?? value)));
    },
    [fetchPage],
  );
  useEffect(() => {
    reload();
  }, [reload]);
  const loadMore = async () => {
    if (!page?.next_cursor || more) return;
    setMore(true);
    try {
      const pageItem = await fetchPage(page.next_cursor);
      setPage(
        (slackListPage) =>
          slackListPage && {
            ...slackListPage,
            rows: [
              ...slackListPage.rows,
              ...pageItem.rows.filter(
                (row: ListRow) => !slackListPage.rows.some((rowItem) => rowItem.id === row.id),
              ),
            ],
            next_cursor: pageItem.next_cursor,
          },
      );
    } catch (error: any) {
      setErr(String(error?.message ?? error));
    } finally {
      setMore(false);
    }
  };
  useEffect(() => {
    if (!mine || me) return;
    slackMe(nodeId)
      .then(setMe)
      .catch(() => setMe([]));
  }, [mine, me, nodeId]);

  const columns = page?.columns ?? [];
  const cols = useMemo(() => prColumns(columns), [columns]);
  const items = useMemo(
    () => (page?.rows ?? []).map((listRow) => toPrItem(listRow, cols)),
    [page, cols],
  );
  const statuses = useMemo(() => statusOptions(items), [items]);
  const shown = useMemo(
    () => filterPrItems(items, { status, mine, me: me ?? [], q: textItem }, columns),
    [items, status, mine, me, textItem, columns],
  );
  const open = openId ? items.find((i) => i.id === openId) : undefined;

  const openTicket = (key: string) => store.openTab({ kind: "ticket", id: `${projectId}:${key}` });
  const startChat = (it: PrItem) =>
    store.openNewChat({
      projectId,
      ticket_keys: it.ticketKey ? [it.ticketKey] : undefined,
      context: {
        label: `PR ${it.name}`,
        text: [
          prContextText(it, columns, page?.title),
          slackUrl(it) && `Slack List row: ${slackUrl(it)}`,
        ]
          .filter(Boolean)
          .join("\n"),
        icon: "github",
      },
    });
  const slackUrl = (it: PrItem) =>
    page?.permalink
      ? `${page.permalink}${page.permalink.includes("?") ? "&" : "?"}record_id=${it.id}`
      : undefined;

  return (
    <div className="relative flex h-full min-h-0 flex-col">
      <div className="shrink-0 space-y-2.5 border-b border-line px-4 pb-3 pt-3 max-md:px-3">
        <div className="flex items-center gap-2">
          {onBack && (
            <button className="icon-btn -ml-1" aria-label="Back to conversations" onClick={onBack}>
              <ArrowLeft size={16} />
            </button>
          )}
          <ListChecks size={15} className="shrink-0 text-ink-3" />
          <h1 className="truncate text-md font-medium text-zinc-100">
            {page?.title || list.label}
          </h1>
          {page && (
            <span className="text-xs tabular-nums text-ink-3">
              {shown.length === items.length ? items.length : `${shown.length} of ${items.length}`}
              {page.next_cursor ? "+" : ""}
            </span>
          )}
          <div className="flex-1" />
          {page?.permalink && (
            <a
              className="icon-btn"
              title="Open the list in Slack"
              aria-label="Open the list in Slack"
              href={page.permalink}
              target="_blank"
              rel="noreferrer"
            >
              <SlackIcon size={13} />
            </a>
          )}
          <button
            className="icon-btn"
            title="Refresh"
            aria-label="Refresh list"
            onClick={() => reload(true)}
          >
            <RefreshCw size={13} />
          </button>
        </div>
        <div className="flex items-center gap-2">
          <label
            className={
              "flex h-8 min-w-0 flex-1 items-center gap-2 rounded-md border border-line-strong " +
              "bg-black/20 px-2.5 focus-within:border-accent/60 md:max-w-xs"
            }
          >
            <Search size={13} className="shrink-0 text-ink-3" />
            <input
              aria-label="Search PRs"
              placeholder="Search PRs"
              value={textItem}
              onChange={(event) => setQ(event.target.value)}
              className="min-w-0 flex-1 bg-transparent text-sm text-zinc-100 outline-none"
            />
            {textItem && (
              <button
                className="icon-btn h-5 w-5"
                aria-label="Clear search"
                onClick={() => setQ("")}
              >
                <X size={12} />
              </button>
            )}
          </label>
          <button
            type="button"
            aria-pressed={mine}
            onClick={() => setMine(!mine)}
            title="Only PRs you authored"
            className={cn(
              "btn",
              mine && "border-accent/40 bg-accent/15 text-violet-100 hover:bg-accent/20",
            )}
          >
            Mine
          </button>
        </div>
        {statuses.length > 0 && (
          <div
            role="radiogroup"
            aria-label="Status"
            className="-mx-1 flex gap-1 overflow-x-auto px-1 scrollbar-none"
          >
            {[{ label: "", count: items.length } as SelectOpt & { count: number }, ...statuses].map(
              (value) => {
                const on = status === value.label;
                return (
                  <button
                    key={value.label || "all"}
                    role="radio"
                    aria-checked={on}
                    onClick={() => setStatus(value.label)}
                    className={cn(
                      "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-full border " +
                        "px-2.5 text-2xs transition-colors max-md:h-8",
                      on
                        ? "border-[var(--sk-outline)] bg-white/[0.09] text-zinc-100"
                        : "border-transparent text-ink-3 hover:bg-[var(--sk-tint)] " +
                            "hover:text-zinc-200",
                    )}
                  >
                    {value.label && (
                      <span
                        className="h-1.5 w-1.5 rounded-full"
                        style={{ backgroundColor: optionColor(value.color) }}
                      />
                    )}
                    {value.label || "All"}
                    <span className="tabular-nums text-ink-4">{value.count}</span>
                  </button>
                );
              },
            )}
          </div>
        )}
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto">
        {err && (
          <div
            className={
              "m-4 rounded-lg border border-red-500/25 " +
              "bg-red-500/[0.06] p-3 text-xs text-red-300"
            }
          >
            {err}
          </div>
        )}
        {!page && !err && (
          <div className="space-y-2 p-4">
            {[...Array(8)].map((_, i) => (
              <div key={i} className="skeleton h-7" />
            ))}
          </div>
        )}
        {page && !shown.length && (
          <Empty icon={ListChecks} title={items.length ? "No PRs match" : "The list is empty"}>
            {mine && me && !me.length
              ? "Couldn't tell who you are in Slack."
              : items.length
                ? "Try another status or clear the search."
                : null}
          </Empty>
        )}
        {page &&
          shown.length > 0 &&
          (mobile ? (
            <ul className="space-y-2 p-3">
              {shown.map((it) => (
                <li key={it.id}>
                  <div
                    role="button"
                    tabIndex={0}
                    data-row={it.id}
                    onClick={() => setOpenId(it.id)}
                    onKeyDown={(event) => {
                      if (event.key === "Enter") setOpenId(it.id);
                    }}
                    className={
                      "card flex w-full cursor-pointer flex-col gap-2 p-3 text-left " +
                      "active:bg-raised"
                    }
                  >
                    <PrName it={it} onTicket={openTicket} clamp />
                    <div className="flex items-center gap-2 text-2xs text-ink-3">
                      <StatusPill selectOpt={it.status} className="min-w-0" />
                      <div className="flex-1" />
                      <span className="flex items-center gap-1">
                        PO
                        <CheckMark flag={it.po} label="PO" />
                      </span>
                      <span className="flex items-center gap-1">
                        QE
                        <CheckMark flag={it.qe} label="QE" />
                      </span>
                      <span className="flex items-center gap-1">
                        CI
                        <CheckMark flag={it.pipelines} label="Pipelines" />
                      </span>
                    </div>
                    <div className="flex items-center gap-2 text-2xs text-ink-3">
                      <span className="flex -space-x-1">
                        {it.authors.map((author) => (
                          <Initials key={author} name={author} />
                        ))}
                      </span>
                      <span className="truncate">{it.authors.join(", ")}</span>
                      <div className="flex-1" />
                      <PrLinks it={it} />
                    </div>
                  </div>
                </li>
              ))}
            </ul>
          ) : (
            <table className="w-full table-fixed text-sm">
              <thead className="sticky top-0 z-10 bg-canvas/95 backdrop-blur">
                <tr className="border-b border-line text-left text-2xs font-medium text-ink-3">
                  <th className="px-4 py-2 font-medium">Pull request</th>
                  <th className="w-[10.5rem] px-2 py-2 font-medium">Dev status</th>
                  <th className="w-9 px-1 py-2 text-center font-medium" title="PO approved">
                    PO
                  </th>
                  <th className="w-9 px-1 py-2 text-center font-medium" title="QE approved">
                    QE
                  </th>
                  <th className="w-9 px-1 py-2 text-center font-medium" title="Pipelines passing">
                    CI
                  </th>
                  <th className="w-[4.5rem] px-2 py-2 font-medium">Author</th>
                  <th className="w-[7.5rem] px-2 py-2 font-medium">Links</th>
                  <th className="w-[5.5rem] px-4 py-2 text-right font-medium">Updated</th>
                </tr>
              </thead>
              <tbody>
                {shown.map((it) => (
                  <tr
                    key={it.id}
                    data-row={it.id}
                    onClick={() => setOpenId(it.id)}
                    aria-selected={openId === it.id}
                    className={cn(
                      "h-10 cursor-pointer border-b border-white/[0.04] transition-colors " +
                        "hover:bg-[var(--sk-tint)]",
                      openId === it.id && "bg-accent/10 hover:bg-accent/10",
                    )}
                  >
                    <td className="px-4">
                      <PrName it={it} onTicket={openTicket} />
                    </td>
                    <td className="px-2">
                      <StatusPill selectOpt={it.status} />
                    </td>
                    <td className="px-1 text-center">
                      <CheckMark flag={it.po} label="PO approved" />
                    </td>
                    <td className="px-1 text-center">
                      <CheckMark flag={it.qe} label="QE approved" />
                    </td>
                    <td className="px-1 text-center">
                      <CheckMark flag={it.pipelines} label="Pipelines passing" />
                    </td>
                    <td className="px-2">
                      <span className="flex -space-x-1">
                        {it.authors.map((author) => (
                          <Initials key={author} name={author} />
                        ))}
                      </span>
                    </td>
                    <td className="px-2">
                      <PrLinks it={it} />
                    </td>
                    <td
                      className={
                        "whitespace-nowrap px-4 text-right " + "text-2xs tabular-nums text-ink-3"
                      }
                    >
                      {agoFromEpochSeconds(it.updated)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          ))}
        {page?.next_cursor && (
          <div className="flex justify-center p-4">
            <button className="btn" onClick={loadMore} disabled={more}>
              {more && <Loader2 size={13} className="animate-spin" />}Load more
            </button>
          </div>
        )}
      </div>

      {open && (
        <PrDrawer
          it={open}
          columns={columns}
          nameKey={cols.name?.key}
          mobile={mobile}
          slackUrl={slackUrl(open)}
          onClose={() => setOpenId(null)}
          onChat={() => startChat(open)}
          onTicket={openTicket}
        />
      )}
    </div>
  );
}
