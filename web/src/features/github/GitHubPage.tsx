import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { CircleDot, Clock, GitPullRequest, Loader2, RefreshCw } from "lucide-react";
import { api } from "@/api/client";
import type { PullRequest } from "@/types";
import { GitHubIcon } from "@/components/ui/BrandIcons";
import { LivePr } from "./PrRow";
import { cn, load, save } from "@/lib/util";
import { useStore } from "@/store/storeContext";
import { PrLine } from "./PrLine";
import { Empty } from "@/components/ui/layout";
import { ProjectAvatar } from "@/components/ui/avatars";

type Scope = "mine" | "chats";
type Which = "open" | "closed";
export const who = (pullRequest: PullRequest) => pullRequest.author_name || pullRequest.author;
export const repoName = (text: string) => text.split("/")[1] ?? text;
export default function GitHubPage({ projectId }: { projectId: string }) {
  const store = useStore();
  const projectItem = store.project(projectId);
  const node = store.state.nodes.find((node) => node.id === projectItem?.node_id);
  const [scope, setScopeState] = useState<Scope>(() =>
    load<string>(`sw.gh.${projectId}.scope`, "mine") === "chats" ? "chats" : "mine",
  );
  const setScope = (kind: Scope) => {
    setScopeState(kind);
    save(`sw.gh.${projectId}.scope`, kind);
  };
  const [which, setWhich] = useState<Which>("open");
  const [lists, setLists] = useState<Partial<Record<Which, PullRequest[]>>>({});
  const [err, setErr] = useState("");
  const [refreshing, setRefreshing] = useState(false);
  const roots = projectItem?.import_roots?.length
    ? projectItem.import_roots
    : projectItem
      ? [projectItem.default_cwd]
      : [];

  const epoch = useRef(0);
  const fetchList = useCallback(
    (kind: Which, fresh = false) => {
      if (!node) return;
      const mine = ++epoch.current;
      setErr("");
      setRefreshing(true);
      api
        .rpc<{ prs: PullRequest[] }>(
          node.id,
          "github.prs",
          { scope: "mine", roots, ...(kind === "closed" ? { state: "closed" } : {}) },
          {
            fresh,
            onUpdate: (data) => {
              if (mine === epoch.current)
                setLists((partial) => ({ ...partial, [kind]: data.prs ?? [] }));
            },
          },
        )
        .then((data) => {
          if (mine === epoch.current)
            setLists((partial) => ({ ...partial, [kind]: data.prs ?? [] }));
        })
        .catch((value) => {
          if (mine === epoch.current) {
            setErr(String(value?.message ?? value));
            setLists((partial) => ({ ...partial, [kind]: partial[kind] ?? [] }));
          }
        })
        .finally(() => {
          if (mine === epoch.current) setRefreshing(false);
        });
    },
    [node?.id, roots.join("|")],
  );
  useEffect(() => {
    fetchList("open");
  }, [fetchList]);
  // The Closed count shows as soon as it's known, like GitHub's; it loads after the open list.
  useEffect(() => {
    if (lists.open && !lists.closed) fetchList("closed");
  }, [lists.open, lists.closed, fetchList]);

  const chatPrs = useMemo(() => {
    const out: { url: string; kind: string; sessionId: string; title: string }[] = [];
    const seen = new Set<string>();
    for (const session of [...store.state.sessions]
      .filter((session) => session.project_id === projectId)
      .sort((first, second) => (second.updated_at ?? "").localeCompare(first.updated_at ?? ""))) {
      for (const pr of session.prs ?? []) {
        if (!seen.has(pr.url)) {
          seen.add(pr.url);
          out.push({ url: pr.url, kind: pr.kind, sessionId: session.id, title: session.title });
        }
      }
    }
    return out.sort(
      (first, second) => (first.kind === "created" ? 0 : 1) - (second.kind === "created" ? 0 : 1),
    );
  }, [store.state.sessions, projectId]);

  if (!projectItem) return null;
  const chat = (pr: PullRequest) =>
    store.openNewChat({
      projectId,
      context: {
        label: `PR ${repoName(pr.repo)} #${pr.number}`,
        icon: "github",
        text:
          `GitHub pull request: ${pr.url}\n` +
          `${pr.title} (${pr.repo} #${pr.number} by ${who(pr)}, ` +
          `${pr.branch} → ${pr.base})`,
      },
    });
  const rows = [...(lists[which] ?? [])].sort((first, second) =>
    which === "open"
      ? second.created.localeCompare(first.created)
      : second.updated.localeCompare(first.updated),
  );
  const loading = lists[which] === undefined;
  const count = (sc: Scope) => (sc === "chats" ? chatPrs.length : lists.open?.length);

  return (
    <div className="gh flex h-full flex-col">
      <header className="shrink-0 border-b border-[var(--gh-border)]">
        <div className="flex items-center gap-3 px-5 pt-4 max-md:px-3 max-md:pt-3">
          <span className="max-md:hidden">
            <ProjectAvatar pick={projectItem} size="md" />
          </span>
          <div className="min-w-0 flex-1 leading-tight">
            <h1 className="flex items-center gap-1.5 text-md font-semibold text-[var(--gh-fg)]">
              <GitHubIcon size={14} />
              Pull requests
            </h1>
            <div className="truncate text-2xs text-[var(--gh-muted)]">{projectItem.name}</div>
          </div>
          <button
            className={
              "flex h-8 w-8 items-center justify-center rounded-md " +
              "text-[var(--gh-muted)] hover:bg-white/[0.06] hover:text-[var(--gh-fg)]"
            }
            aria-label="Refresh"
            title="Refresh"
            onClick={() => {
              fetchList("open", true);
              fetchList("closed", true);
            }}
          >
            <RefreshCw size={14} className={cn(refreshing && "animate-spin")} />
          </button>
        </div>
        <nav
          role="tablist"
          aria-label="Pull request list"
          className="scrollbar-none -mb-px mt-2 flex gap-1 overflow-x-auto px-4 max-md:px-2"
        >
          {(["mine", "chats"] as Scope[]).map((sc) => (
            <button
              key={sc}
              role="tab"
              aria-selected={scope === sc}
              onClick={() => setScope(sc)}
              className={cn(
                "flex shrink-0 items-center gap-1.5 border-b-2 px-2.5 pb-2 pt-1 " +
                  "text-xs font-medium transition-colors",
                scope === sc
                  ? "border-[#f78166] font-semibold text-[var(--gh-fg)]"
                  : "border-transparent text-[var(--gh-muted)] hover:text-[var(--gh-fg)]",
              )}
            >
              {sc === "mine" ? "Mine" : "From chats"}
              {count(sc) != null && <span className="gh-counter">{count(sc)}</span>}
            </button>
          ))}
        </nav>
      </header>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="mx-auto max-w-6xl p-5 max-md:p-2">
          {!node?.features?.includes("github") ? (
            <Empty icon={GitPullRequest} title="GitHub isn't available" className="mt-16">
              The project's machine has no signed-in <code>gh</code> CLI.
            </Empty>
          ) : scope === "chats" ? (
            chatPrs.length ? (
              <section className="gh-box">
                <header className="gh-box-head">
                  <GitPullRequest size={14} className="text-[var(--gh-muted)]" />
                  <span className="font-semibold text-[var(--gh-fg)]">
                    Opened or linked in chats
                  </span>
                  <span className="ml-auto text-[var(--gh-muted)]">{chatPrs.length}</span>
                </header>
                <div className="divide-y divide-[var(--gh-muted-border)]">
                  {chatPrs.map((chatPr) => (
                    <LivePr
                      projectId={projectId}
                      key={chatPr.url}
                      nodeId={node.id}
                      url={chatPr.url}
                      kind={chatPr.kind}
                      onChat={chat}
                      extra={
                        <Link
                          to={`/s/${chatPr.sessionId}`}
                          onClick={() => store.openTab({ kind: "session", id: chatPr.sessionId })}
                          className={
                            "max-w-56 truncate text-[var(--gh-muted)] underline " +
                            "decoration-white/15 underline-offset-2 hover:text-[var(--gh-fg)]"
                          }
                        >
                          {chatPr.title}
                        </Link>
                      }
                    />
                  ))}
                </div>
              </section>
            ) : (
              <Empty icon={GitPullRequest} title="No PRs from chats yet" className="mt-16">
                Pull requests your agents open or link show up here.
              </Empty>
            )
          ) : (
            <section className="gh-box">
              <header
                className="gh-box-head gap-4 py-3"
                role="group"
                aria-label="Pull request state"
              >
                {(["open", "closed"] as Which[]).map((kind) => (
                  <button
                    key={kind}
                    aria-pressed={which === kind}
                    onClick={() => setWhich(kind)}
                    className={cn(
                      "flex items-center gap-1.5 text-base",
                      which === kind
                        ? "font-semibold text-[var(--gh-fg)]"
                        : "text-[var(--gh-muted)] hover:text-[var(--gh-fg)]",
                    )}
                  >
                    {kind === "open" ? "Open" : "Closed"}
                    {lists[kind] && <span className="gh-counter">{lists[kind]!.length}</span>}
                  </button>
                ))}
                <span className="ml-auto text-xs text-[var(--gh-muted)]">Newest</span>
              </header>
              {err && !rows.length ? (
                <p className="p-4 text-xs text-[#ffa198]">{err}</p>
              ) : loading ? (
                <p className="flex items-center gap-2 p-4 text-xs text-[var(--gh-muted)]">
                  <Loader2 size={13} className="animate-spin" />
                  Loading pull requests…
                </p>
              ) : !rows.length ? (
                <div className="flex flex-col items-center gap-2 py-12 text-[var(--gh-muted)]">
                  {which === "open" ? <CircleDot size={24} /> : <Clock size={24} />}
                  <p className="text-sm font-semibold text-[var(--gh-fg)]">
                    {which === "open" ? "No open pull requests" : "No closed pull requests"}
                  </p>
                </div>
              ) : (
                <div className="divide-y divide-[var(--gh-muted-border)]">
                  {rows.map((row) => (
                    <PrLine
                      key={row.url}
                      projectId={projectId}
                      pullRequest={row}
                      onChat={() => chat(row)}
                    />
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
