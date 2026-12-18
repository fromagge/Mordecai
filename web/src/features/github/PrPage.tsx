import { useCallback, useEffect, useState } from "react";
import {
  Check,
  CheckCircle2,
  Copy,
  ChevronDown,
  CircleDot,
  TriangleAlert,
  X as XIcon,
  Clock,
  ExternalLink,
  FileDiff,
  GitCommitHorizontal,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  Loader2,
  MessageSquare,
  MessageSquarePlus,
  RefreshCw,
  XCircle,
} from "lucide-react";
import { api } from "@/api/client";
import { confirmDialog } from "@/components/ui/Dialogs";
import { GhAvatar, ghLabelStyle } from "./PrRow";
import FilesChanged from "./Diff";
import { cn } from "@/lib/util";
import { useUsageView } from "@/lib/usage";
import { ghAgo } from "./GhMarkdown";
import { type Detail, type Tab, type Thread } from "@/types/githubPr";
import { commentTimestamp, isBot, Entry } from "./pr/CommentBox";
import {
  PASS,
  WAIT,
  MergeRow,
  Circle,
  SubRow,
  Donut,
  CheckGroup,
  CheckSuite,
} from "./pr/ChecksPanel";
import { MethodMenu } from "./pr/MethodMenu";
import { MdEditor } from "./pr/MdEditor";
import { Side } from "./pr/Side";
import { ReviewMenu } from "./pr/ReviewMenu";
import { DiffStat } from "./diff/DiffStat";
import { ThreadBox } from "./diff/ThreadBox";
import { useStore } from "@/store/storeContext";

export default function PrPage({ projectId, url }: { projectId: string; url: string }) {
  const store = useStore();
  const nodeId = store.project(projectId)?.node_id;
  const [data, setData] = useState<Detail>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [tab, setTab] = useState<Tab>("conversation");
  useUsageView("pr", tab);
  const [body, setBody] = useState("");
  const [note, setNote] = useState("");
  const [review, setReview] = useState("comment");
  const [method, setMethod] = useState("");
  const [showResolved, setShowResolved] = useState(false);

  const fetchDetail = useCallback(
    async (fresh = false) => {
      if (!nodeId) return;
      setLoading(true);
      setError("");
      try {
        setData(await api.rpc<Detail>(nodeId, "github.pr_detail", { url }, { fresh }));
      } catch (error) {
        setError(String((error as Error)?.message ?? error));
      } finally {
        setLoading(false);
      }
    },
    [nodeId, url],
  );
  useEffect(() => {
    void fetchDetail();
  }, [fetchDetail]);

  const action = async (name: string, fields: object = {}): Promise<boolean> => {
    if (busy || loading || !nodeId || !data) return false;
    const label =
      {
        approve: "Approve",
        request_changes: "Request changes on",
        comment: "Comment on",
        merge: "Merge",
        resolve_thread: "Resolve a conversation on",
        unresolve_thread: "Unresolve a conversation on",
      }[name] ?? name;
    const ok = await confirmDialog({
      title: `${label} ${data.repo.split("/")[1]} #${data.number}?`,
      body:
        name === "merge"
          ? `This merges into ${data.base} using ${method || data.merge_methods[0]}.`
          : ["approve", "comment", "request_changes"].includes(name)
            ? body || "Approve without a comment."
            : "This updates the conversation on GitHub.",
      confirmLabel: name === "merge" ? "Merge" : "Confirm",
      danger: name === "merge",
    });
    if (!ok) return false;
    setBusy(true);
    setError("");
    try {
      setData(
        await api.rpc<Detail>(
          nodeId,
          "github.pr_action",
          { url, action: name, ...fields },
          { fresh: true },
        ),
      );
      return true;
    } catch (error) {
      setError(String((error as Error)?.message ?? error));
      return false;
    } finally {
      setBusy(false);
    }
  };

  if (!data) {
    return (
      <div className={cn("gh h-full p-6 max-md:p-3", !error && "flex items-center justify-center")}>
        {error ? (
          <>
            <p role="alert" className="text-sm text-[#ffa198]">
              {error}
            </p>
            <button className="gh-btn mt-3" onClick={() => fetchDetail(true)}>
              Retry
            </button>
          </>
        ) : (
          <span className="flex items-center gap-2 text-sm text-[var(--gh-muted)]">
            <Loader2 className="animate-spin" size={15} />
            Loading pull request…
          </span>
        )}
      </div>
    );
  }

  const threads = data.threads ?? [];
  const unresolved = threads.filter((thread) => !thread.isResolved);
  const resolved = threads.filter((thread) => thread.isResolved);
  const timeline = [
    ...(data.timeline ?? []),
    ...(data.reviews ?? []).filter((comment) => comment.body || comment.state !== "COMMENTED"),
  ].sort((first, second) => commentTimestamp(first).localeCompare(commentTimestamp(second)));
  const checks = data.check_runs ?? [];
  const failing = checks.filter(
    (check) => !PASS.includes(check.state) && !WAIT.includes(check.state),
  );
  const pending = checks.filter((check) => WAIT.includes(check.state));
  const merged = data.state === "MERGED",
    closed = data.state === "CLOSED";
  const StateIcon = merged
    ? GitMerge
    : closed
      ? GitPullRequestClosed
      : data.draft
        ? GitPullRequestDraft
        : GitPullRequest;
  const stateLabel = merged ? "Merged" : closed ? "Closed" : data.draft ? "Draft" : "Open";
  const stateBg = merged
    ? "bg-[var(--gh-done-bg)]"
    : closed
      ? "bg-[var(--gh-closed-bg)]"
      : data.draft
        ? "bg-[var(--gh-draft-bg)]"
        : "bg-[var(--gh-open-bg)]";
  const methods = data.merge_methods ?? [];
  const chosen = methods.includes(method) ? method : (methods[0] ?? "");
  const reviewers = [
    ...data.approvals.map((approval) => ({
      l: approval,
      icon: <Check size={14} className="text-[var(--gh-open)]" />,
      title: "Approved these changes",
    })),
    ...data.changes_requested_by.map((text) => ({
      l: text,
      icon: <XCircle size={14} className="text-[var(--gh-closed)]" />,
      title: "Requested changes",
    })),
    ...data.requested
      .filter((text) => !data.approvals.includes(text) && !data.changes_requested_by.includes(text))
      .map((text) => ({
        l: text,
        icon: <span className="h-2 w-2 rounded-full bg-[#d29922]" />,
        title: "Awaiting requested review",
      })),
  ];

  const thread = (thread: Thread) => (
    <details
      key={thread.id}
      open={!thread.isResolved}
      className="gh-box group relative z-10 bg-[var(--gh-bg)] md:ml-14"
    >
      <summary
        className={
          "flex cursor-pointer list-none items-center gap-2 border-b border-[var(--gh-border)] " +
          "bg-[var(--gh-subtle)] px-4 py-2 text-xs max-md:px-3"
        }
      >
        <ChevronDown
          size={14}
          className={
            "shrink-0 -rotate-90 text-[var(--gh-muted)] " +
            "transition-transform group-open:rotate-0"
          }
        />
        <span className="min-w-0 truncate font-mono text-[var(--gh-accent)]">
          {thread.path}
          {thread.line ? `:${thread.line}` : ""}
        </span>
        {thread.isOutdated && (
          <span
            className={
              "rounded-full border " + "border-[var(--gh-border)] px-2 " + "text-[var(--gh-muted)]"
            }
          >
            Outdated
          </span>
        )}
        <span
          className={cn(
            "ml-auto shrink-0 rounded-full px-2 py-0.5 font-medium",
            thread.isResolved
              ? "bg-[#238636]/20 text-[var(--gh-open)]"
              : "bg-[#9e6a03]/25 text-[#d29922]",
          )}
        >
          {thread.isResolved ? "Resolved" : "Unresolved"}
        </span>
      </summary>
      <div className="px-3">
        <ThreadBox
          diffThread={thread}
          footer={
            (thread.isResolved ? thread.viewerCanUnresolve : thread.viewerCanResolve) ? (
              <div className="border-t border-[var(--gh-border)] bg-[var(--gh-subtle)] px-3 py-2">
                <button
                  className="gh-btn !h-7 !text-xs"
                  disabled={busy || loading}
                  onClick={() =>
                    action(thread.isResolved ? "unresolve_thread" : "resolve_thread", {
                      thread_id: thread.id,
                    })
                  }
                >
                  {thread.isResolved ? "Unresolve conversation" : "Resolve conversation"}
                </button>
              </div>
            ) : undefined
          }
        />
      </div>
    </details>
  );

  const skipped = checks.filter((check) => check.state === "SKIPPED");
  const neutral = checks.filter((check) => check.state === "NEUTRAL");
  const passed = checks.filter((check) => check.state === "SUCCESS");
  const checkSummary = [
    failing.length && `${failing.length} failing`,
    neutral.length && `${neutral.length} neutral`,
    pending.length && `${pending.length} pending`,
    skipped.length && `${skipped.length} skipped`,
    passed.length && `${passed.length} successful`,
  ]
    .filter(Boolean)
    .join(", ");
  const reviewOk = data.review === "APPROVED",
    reviewBad = data.review === "CHANGES_REQUESTED";
  const waiting = data.requested.filter(
    (text) => !data.approvals.includes(text) && !data.changes_requested_by.includes(text),
  );
  const methodLabel = (text: string) =>
    text === "squash"
      ? "Squash and merge"
      : text === "rebase"
        ? "Rebase and merge"
        : "Merge pull request";
  const behind = data.merge_state === "BEHIND";
  const canMerge = data.ready_to_merge && data.viewer_can_merge && !!chosen;

  // GitHub's merge box, kept at the top of the conversation so the state of the PR is the first
  // thing you see.
  const mergeBox =
    merged || closed ? (
      <section aria-label="Merge status" className="relative z-10 flex gap-4">
        <span
          className={cn(
            "flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-white " +
              "max-md:hidden",
            merged ? "bg-[var(--gh-done-bg)]" : "bg-[var(--gh-closed-bg)]",
          )}
        >
          <StateIcon size={20} />
        </span>
        <div
          className={cn(
            "gh-box flex-1 bg-[var(--gh-bg)] px-4 py-3",
            merged ? "!border-[var(--gh-done-bg)]" : "!border-[var(--gh-border)]",
          )}
        >
          <div className="text-base font-semibold text-[var(--gh-fg)]">
            {merged
              ? "Pull request successfully merged and closed"
              : "Closed with unmerged commits"}
          </div>
          <div className="text-xs text-[var(--gh-muted)]">
            {merged
              ? "You're all set — the branch has been merged."
              : "This pull request is closed."}
          </div>
        </div>
      </section>
    ) : (
      <section aria-label="Merge status" className="relative z-10 flex gap-4">
        <span
          className={cn(
            "flex h-10 w-10 shrink-0 items-center justify-center rounded-md text-white " +
              "max-md:hidden",
            data.ready_to_merge ? "bg-[var(--gh-open-bg)]" : "bg-[#656c76]",
          )}
        >
          <GitMerge size={20} />
        </span>
        <div
          className={cn(
            "gh-box min-w-0 flex-1 divide-y divide-[var(--gh-border)] bg-[var(--gh-bg)]",
            data.ready_to_merge ? "!border-[var(--gh-open-bg)]" : "!border-[var(--gh-border)]",
          )}
        >
          <MergeRow
            icon={
              <Circle tone={reviewOk ? "ok" : "bad"}>
                {reviewOk ? (
                  <Check size={12} strokeWidth={3} />
                ) : (
                  <XIcon size={12} strokeWidth={3} />
                )}
              </Circle>
            }
            title={
              reviewOk ? "Changes approved" : reviewBad ? "Changes requested" : "Review required"
            }
            detail={
              reviewOk
                ? `${data.approvals.length} approving review` +
                  `${data.approvals.length === 1 ? "" : "s"} by reviewers with write access.`
                : reviewBad
                  ? `${data.changes_requested_by.length} review` +
                    `${data.changes_requested_by.length === 1 ? "" : "s"} ` +
                    "requesting changes by reviewers with write access."
                  : "At least 1 approving review is required by reviewers with write access."
            }
            sub={
              waiting.length > 0 && (
                <SubRow
                  label={`${waiting.length} pending review${waiting.length === 1 ? "" : "s"}`}
                >
                  {waiting.map((text) => (
                    <li key={text} className="flex items-center gap-2 py-1 text-xs">
                      <GhAvatar login={text} size={16} />
                      <strong className="text-[var(--gh-fg)]">{text.replace(/^@/, "")}</strong>
                      <span className="text-[var(--gh-muted)]">Awaiting requested review</span>
                    </li>
                  ))}
                </SubRow>
              )
            }
          >
            {reviewers.filter((reviewer) => !waiting.includes(reviewer.l)).length > 0 && (
              <ul className="bg-[var(--gh-inset)] px-4 py-2">
                {reviewers
                  .filter((reviewer) => !waiting.includes(reviewer.l))
                  .map((reviewer) => (
                    <li
                      key={reviewer.l + reviewer.title}
                      className="flex items-center gap-2 py-1 text-xs"
                    >
                      <GhAvatar login={reviewer.l} size={16} />
                      <strong className="text-[var(--gh-fg)]">
                        {reviewer.l.replace(/^@/, "")}
                      </strong>
                      <span className="text-[var(--gh-muted)]">{reviewer.title.toLowerCase()}</span>
                      <span className="ml-auto">{reviewer.icon}</span>
                    </li>
                  ))}
              </ul>
            )}
          </MergeRow>
          <MergeRow
            startOpen={failing.length > 0 || pending.length > 0}
            icon={
              checks.length ? (
                <Donut
                  ok={passed.length}
                  bad={failing.length}
                  wait={pending.length}
                  rest={skipped.length + neutral.length}
                />
              ) : (
                <Circle tone="none">
                  <CircleDot size={12} />
                </Circle>
              )
            }
            title={
              !checks.length
                ? "No checks"
                : failing.length
                  ? "Some checks were not successful"
                  : pending.length
                    ? "Some checks haven't completed yet"
                    : "All checks have passed"
            }
            detail={
              checks.length
                ? `${checkSummary} check${checks.length === 1 ? "" : "s"}`
                : "No status checks are reported for this branch."
            }
          >
            {checks.length > 0 && (
              <div className="max-h-80 overflow-y-auto bg-[var(--gh-inset)] px-4 py-1">
                {(
                  [
                    ["failing", failing],
                    ["pending", pending],
                    ["neutral", neutral],
                    ["skipped", skipped],
                    ["successful", passed],
                  ] as const
                )
                  .filter(([, items]) => items.length)
                  .map(([name, list]) => (
                    <CheckGroup
                      key={name}
                      name={name}
                      list={list}
                      startOpen={name !== "successful"}
                    />
                  ))}
              </div>
            )}
          </MergeRow>
          {unresolved.length > 0 && (
            <MergeRow
              icon={
                <Circle tone="wait">
                  <MessageSquare size={11} strokeWidth={2.5} />
                </Circle>
              }
              title={
                `${unresolved.length} unresolved conversation` +
                `${unresolved.length === 1 ? "" : "s"}`
              }
              detail={`${resolved.length} of ${threads.length} conversations resolved.`}
            />
          )}
          {unresolved.length === 0 && threads.length > 0 && (
            <MergeRow
              icon={
                <Circle tone="ok">
                  <Check size={12} strokeWidth={3} />
                </Circle>
              }
              title="All conversations resolved"
              detail={`${threads.length} conversation${threads.length === 1 ? "" : "s"} resolved.`}
            />
          )}
          {behind && (
            <MergeRow
              icon={
                <Circle tone="none">
                  <TriangleAlert size={12} strokeWidth={2.5} />
                </Circle>
              }
              title="This branch is out-of-date with the base branch"
              detail={`Merge the latest changes from ${data.base} into this branch.`}
              action={
                <a className="gh-btn" href={url} target="_blank" rel="noreferrer">
                  Update branch
                </a>
              }
            />
          )}
          {data.mergeable === "CONFLICTING" ? (
            <MergeRow
              icon={
                <Circle tone="bad">
                  <TriangleAlert size={12} strokeWidth={2.5} />
                </Circle>
              }
              title="This branch has conflicts that must be resolved"
              detail={`Resolve the conflicts with ${data.base} before merging.`}
            />
          ) : data.mergeable === "MERGEABLE" ? (
            <MergeRow
              icon={
                <Circle tone="ok">
                  <Check size={12} strokeWidth={3} />
                </Circle>
              }
              title="No conflicts with base branch"
              detail="Merging can be performed automatically."
            />
          ) : (
            <MergeRow
              icon={<Loader2 size={24} className="animate-spin text-[var(--gh-muted)]" />}
              title="Checking for the ability to merge automatically…"
              detail="Hang in there while we check the branch's status."
            />
          )}
          {!data.ready_to_merge && (
            <MergeRow
              icon={
                <Circle tone="bad">
                  <TriangleAlert size={12} strokeWidth={2.5} />
                </Circle>
              }
              title="Merging is blocked"
              detail={data.merge_blockers.join(" · ") || "Requirements for merging aren't met yet."}
            />
          )}
          <div
            className={
              "flex flex-wrap items-center gap-3 " + "bg-[var(--gh-subtle)] px-4 py-3 max-md:px-3"
            }
          >
            <div
              className={cn(
                "flex overflow-hidden rounded-md border",
                canMerge ? "border-[rgba(240,246,252,0.1)]" : "border-[var(--gh-border)]",
              )}
            >
              <button
                className={cn(
                  "h-8 px-3 text-base font-medium",
                  canMerge
                    ? "bg-[var(--gh-open-bg)] text-white hover:bg-[#29903b]"
                    : "bg-[#212830] text-[var(--gh-muted)] opacity-60",
                )}
                disabled={busy || loading || !canMerge}
                onClick={() => action("merge", { method: chosen })}
              >
                {busy ? <Loader2 size={13} className="mr-1.5 inline animate-spin" /> : null}
                {methodLabel(chosen)}
              </button>
              {methods.length > 1 && (
                <MethodMenu
                  methods={methods}
                  chosen={chosen}
                  label={methodLabel}
                  onPick={setMethod}
                  disabled={busy}
                  primary={canMerge}
                />
              )}
            </div>
            <span className="text-xs text-[var(--gh-muted)]">
              {data.ready_to_merge
                ? "Ready to merge."
                : "Merging is blocked until the requirements above are met."}{" "}
              You can also merge on{" "}
              <a className="gh-link" href={url} target="_blank" rel="noreferrer">
                GitHub
              </a>
              .
            </span>
          </div>
        </div>
      </section>
    );

  const participants = [
    ...new Set(
      [
        data.author,
        ...timeline.map((comment) => comment.author?.login),
        ...threads.flatMap((thread) => thread.comments.nodes.map((node) => node.author?.login)),
      ].filter((text): text is string => !!text && !isBot(text)),
    ),
  ];
  const startChat = () =>
    store.openNewChat({
      projectId,
      context: {
        label: `PR ${data.repo.split("/")[1] ?? data.repo} #${data.number}`,
        icon: "github",
        text:
          `GitHub pull request: ${url}\n${data.title} (${data.repo} #${data.number} ` +
          `by ${data.author_name || data.author}, ${data.branch} → ${data.base})`,
      },
    });
  const tabs: [Tab, string, number, typeof MessageSquare][] = [
    ["conversation", "Conversation", timeline.length + threads.length, MessageSquare],
    ["commits", "Commits", data.commits_count, GitCommitHorizontal],
    ["checks", "Checks", checks.length, CheckCircle2],
    ["files", "Files changed", data.files_count, FileDiff],
  ];

  return (
    <div className="gh h-full min-w-0 overflow-y-auto overflow-x-hidden">
      <div
        className={cn(
          "mx-auto space-y-4 px-8 py-6 [overflow-wrap:anywhere] max-md:px-3 max-md:py-4",
          tab === "files" || tab === "checks" ? "max-w-[100rem]" : "max-w-[80rem]",
        )}
      >
        <header className="space-y-2">
          <div className="flex items-start gap-2">
            <h1
              className={
                "min-w-0 flex-1 text-[2rem] font-normal leading-[2.5rem] text-[var(--gh-fg)] " +
                "max-md:text-xl"
              }
            >
              {data.title}{" "}
              <span className="font-normal text-[var(--gh-muted)]">#{data.number}</span>
            </h1>
            <div className="mt-1 flex shrink-0 items-center gap-2">
              <button
                className="gh-btn w-8 !px-0"
                aria-label="Refresh pull request"
                title="Refresh"
                disabled={loading || busy}
                onClick={() => fetchDetail(true)}
              >
                <RefreshCw
                  size={16}
                  className={cn("text-[var(--gh-muted)]", loading && "animate-spin")}
                />
              </button>
              <button
                className="gh-btn gh-btn-primary w-8 !px-0"
                aria-label="Start a chat about this pull request"
                title="Start a chat"
                onClick={startChat}
              >
                <MessageSquarePlus size={16} />
              </button>
              <a
                className="gh-btn w-8 !px-0"
                href={url}
                target="_blank"
                rel="noreferrer"
                aria-label="Open on GitHub"
                title="Open on GitHub"
              >
                <ExternalLink size={16} className="text-[var(--gh-muted)]" />
              </a>
            </div>
          </div>
          <div
            className={
              "flex flex-wrap items-center gap-x-1 gap-y-1.5 " + "text-base text-[var(--gh-muted)]"
            }
          >
            <span className={cn("gh-state mr-1", stateBg)}>
              <StateIcon size={16} />
              {stateLabel}
            </span>
            <span>
              <strong className="font-semibold">{data.author || data.author_name}</strong>{" "}
              {merged ? "merged" : "wants to merge"} {data.commits_count} commit
              {data.commits_count === 1 ? "" : "s"} into
            </span>
            <code
              className={
                "gh-mono rounded-md bg-[#388bfd1a] px-1.5 py-0.5 text-xs leading-[1.125rem] " +
                "text-[#4493f8]"
              }
            >
              {data.base}
            </code>
            <span>from</span>
            <code
              className={
                "gh-mono max-w-full truncate rounded-md bg-[#388bfd1a] px-1.5 py-0.5 text-xs " +
                "leading-[1.125rem] text-[#4493f8]"
              }
              title={data.branch}
            >
              {data.branch}
            </code>
          </div>
        </header>

        <nav
          role="tablist"
          aria-label="Pull request details"
          className={
            "scrollbar-none flex items-end overflow-x-auto " + "border-b border-[var(--gh-border)]"
          }
        >
          {tabs.map(([id, name, count, Icon]) => (
            <button
              key={id}
              role="tab"
              aria-selected={tab === id}
              onClick={() => setTab(id)}
              className={cn(
                "-mb-px flex h-10 shrink-0 items-center gap-2 rounded-t-md border px-3 text-base",
                tab === id
                  ? "border-[var(--gh-border)] border-b-[var(--gh-bg)] bg-[var(--gh-bg)] " +
                      "text-[var(--gh-fg)]"
                  : "border-transparent text-[var(--gh-muted)] hover:text-[var(--gh-fg)]",
              )}
            >
              <Icon size={16} className="text-[var(--gh-muted)]" />
              {name}
              <span className="gh-counter">{count}</span>
            </button>
          ))}
          <span className="ml-auto shrink-0 pb-2 max-md:hidden">
            <DiffStat add={data.additions ?? 0} del={data.deletions ?? 0} />
          </span>
        </nav>
        {error && (
          <p
            role="alert"
            className={
              "rounded-md border border-[var(--gh-closed)]/40 bg-[var(--gh-closed)]/10 p-3 " +
              "text-sm text-[#ffa198]"
            }
          >
            {error}
          </p>
        )}
        {data.truncated && (
          <p className="text-xs text-[#d29922]">
            Showing the first results only; open on GitHub for the full history.
          </p>
        )}

        {tab === "conversation" && (
          <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_20rem]">
            <div className="relative space-y-4">
              <div
                aria-hidden
                className={
                  "absolute bottom-0 left-[4.5rem] top-4 w-0.5 bg-[var(--gh-muted-border)] " +
                  "max-md:hidden"
                }
              />
              {mergeBox}
              <Entry
                prAuthor={data.author}
                entry={{
                  author: { login: data.author },
                  body: data.body,
                  createdAt: data.created,
                  submittedAt: "",
                  state: "",
                  url,
                }}
              />
              {unresolved.length > 0 && <div className="space-y-3">{unresolved.map(thread)}</div>}
              {timeline.map((comment, i) => (
                <Entry key={`${comment.url}:${i}`} entry={comment} prAuthor={data.author} />
              ))}
              {resolved.length > 0 && (
                <div className="relative z-10 space-y-3 md:pl-14">
                  <button
                    className={
                      "gh-muted-link flex items-center gap-1.5 bg-[var(--gh-bg)] py-1 text-xs " +
                      "font-medium"
                    }
                    onClick={() => setShowResolved(!showResolved)}
                  >
                    <ChevronDown
                      size={13}
                      className={cn("transition-transform", !showResolved && "-rotate-90")}
                    />
                    {resolved.length} resolved conversation{resolved.length === 1 ? "" : "s"}
                  </button>
                  {showResolved && (
                    <div className="space-y-3 md:-ml-14">{resolved.map(thread)}</div>
                  )}
                </div>
              )}
              {data.state === "OPEN" && (
                <section aria-label="Add a comment" className="relative z-10 md:pl-14">
                  <h2 className="mb-2 text-base font-semibold text-[var(--gh-fg)]">
                    Add a comment
                  </h2>
                  <MdEditor
                    label="Comment body"
                    value={note}
                    onChange={setNote}
                    placeholder="Add your comment here..."
                  />
                  <div className="mt-2 flex justify-end">
                    <button
                      className="gh-btn gh-btn-primary"
                      disabled={busy || loading || !note.trim()}
                      onClick={async () => {
                        if (await action("comment", { body: note })) setNote("");
                      }}
                    >
                      Comment
                    </button>
                  </div>
                </section>
              )}
            </div>
            <aside
              aria-label="Pull request info"
              className={
                "max-lg:order-first max-lg:grid max-lg:grid-cols-3 max-lg:gap-4 " +
                "max-md:grid-cols-1"
              }
            >
              <Side title="Reviewers">
                {reviewers.length ? (
                  <ul className="space-y-2">
                    {reviewers.map((reviewer) => (
                      <li
                        key={reviewer.l + reviewer.title}
                        className="flex items-center gap-2"
                        title={reviewer.title}
                      >
                        <GhAvatar login={reviewer.l} size={20} />
                        <span className="min-w-0 flex-1 truncate font-semibold">
                          {reviewer.l.replace(/^@/, "")}
                        </span>
                        {reviewer.icon}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <span>No reviews</span>
                )}
              </Side>
              <Side title="Assignees">
                {data.assignees?.length ? (
                  <ul className="space-y-2">
                    {data.assignees.map((assignee) => (
                      <li key={assignee} className="flex items-center gap-2">
                        <GhAvatar login={assignee} size={20} />
                        <span className="font-semibold text-[var(--gh-fg)]">{assignee}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <span>No one assigned</span>
                )}
              </Side>
              <Side title="Labels">
                {data.labels?.length ? (
                  <div className="flex flex-wrap gap-1">
                    {data.labels.map((label) => (
                      <span key={label.name} className="gh-label" style={ghLabelStyle(label.color)}>
                        {label.name}
                      </span>
                    ))}
                  </div>
                ) : (
                  <span>None yet</span>
                )}
              </Side>
              {participants.length > 0 && (
                <Side
                  title={
                    `${participants.length} participant` + `${participants.length === 1 ? "" : "s"}`
                  }
                >
                  <div className="flex flex-wrap gap-1">
                    {participants.map((participant) => (
                      <GhAvatar key={participant} login={participant} size={26} />
                    ))}
                  </div>
                </Side>
              )}
            </aside>
          </div>
        )}

        {tab === "commits" &&
          (() => {
            // GitHub groups commits by day ("Commits on Oct 29, 2026") on a timeline.
            const list = data.commits ?? [];
            const day = (data: (typeof list)[number]) =>
              data.commit.committedDate
                ? new Date(data.commit.committedDate).toLocaleDateString("en-US", {
                    month: "short",
                    day: "numeric",
                    year: "numeric",
                  })
                : "";
            const days = [...new Set(list.map(day))];
            return (
              <div className="space-y-4">
                {days.map((dayItem) => (
                  <section key={dayItem} className="relative pl-8">
                    <div
                      aria-hidden
                      className={
                        "absolute bottom-0 left-[0.4375rem] top-6 w-0.5 " +
                        "bg-[var(--gh-muted-border)]"
                      }
                    />
                    <h3
                      className={
                        "relative -ml-8 mb-2 flex items-center gap-2 text-base " +
                        "text-[var(--gh-muted)]"
                      }
                    >
                      <GitCommitHorizontal size={16} />
                      {dayItem ? `Commits on ${dayItem}` : "Commits"}
                    </h3>
                    <div
                      className={
                        "gh-box relative divide-y " +
                        "divide-[var(--gh-border)] " +
                        "bg-[var(--gh-bg)]"
                      }
                    >
                      {list
                        .filter((data) => day(data) === dayItem)
                        .map(({ commit }) => {
                          const login = commit.author?.user?.login,
                            rollup = commit.statusCheckRollup?.state;
                          return (
                            <div
                              key={commit.oid}
                              className="flex items-center gap-3 px-4 py-2 max-md:px-3"
                            >
                              <div className="min-w-0 flex-1">
                                <a
                                  className={
                                    "block truncate text-base font-medium leading-6 " +
                                    "text-[var(--gh-fg)] hover:text-[var(--gh-accent)] " +
                                    "hover:underline"
                                  }
                                  href={commit.url}
                                  target="_blank"
                                  rel="noreferrer"
                                >
                                  {commit.messageHeadline}
                                </a>
                                <div
                                  className={
                                    "flex items-center gap-1 text-xs leading-[1.125rem] " +
                                    "text-[var(--gh-muted)]"
                                  }
                                >
                                  <GhAvatar
                                    login={login || commit.author?.name || "ghost"}
                                    src={commit.author?.avatarUrl}
                                    size={16}
                                  />
                                  <strong className="font-normal">
                                    {login || commit.author?.name}
                                  </strong>{" "}
                                  committed
                                  {commit.committedDate && <> {ghAgo(commit.committedDate)}</>}
                                  {rollup && (
                                    <>
                                      {" · "}
                                      {rollup === "SUCCESS" ? (
                                        <Check size={14} className="text-[var(--gh-open)]" />
                                      ) : WAIT.includes(rollup) ? (
                                        <span className="h-2 w-2 rounded-full bg-[#d29922]" />
                                      ) : (
                                        <XIcon size={14} className="text-[var(--gh-closed)]" />
                                      )}
                                    </>
                                  )}
                                </div>
                              </div>
                              <code className="gh-mono shrink-0 text-xs text-[var(--gh-muted)]">
                                {commit.oid.slice(0, 7)}
                              </code>
                              <button
                                className={
                                  "flex h-7 w-7 shrink-0 items-center justify-center rounded-md " +
                                  "text-[var(--gh-muted)] hover:bg-white/[0.06] " +
                                  "hover:text-[var(--gh-fg)]"
                                }
                                aria-label="Copy full SHA"
                                title="Copy full SHA"
                                onClick={() => navigator.clipboard?.writeText(commit.oid)}
                              >
                                <Copy size={14} />
                              </button>
                            </div>
                          );
                        })}
                    </div>
                  </section>
                ))}
              </div>
            );
          })()}

        {tab === "checks" &&
          (() => {
            // GitHub's checks tab: the head commit's status, then each workflow as a collapsible
            // group of its jobs.
            const head =
              (data.commits ?? []).find((dataItem) => dataItem.commit.oid === data.head_oid)
                ?.commit ?? (data.commits ?? []).at(-1)?.commit;
            // Group by the workflow or app the node reports; older nodes only have
            // "Workflow / job" names.
            const suiteOf = (data: (typeof checks)[number]) =>
              data.suite || data.name.split(" / ")[0];
            const groups = [...new Set(checks.map(suiteOf))].map((text) => ({
              g: text,
              list: checks.filter((check) => suiteOf(check) === text),
            }));
            const tone = failing.length
              ? "bad"
              : pending.length
                ? "wait"
                : checks.length
                  ? "ok"
                  : "none";
            return (
              <section>
                <div
                  className={
                    "flex items-center gap-2 border-b " + "border-[var(--gh-border)] px-3 pb-3"
                  }
                >
                  <Circle tone={tone}>
                    {tone === "bad" ? (
                      <XIcon size={14} strokeWidth={3} />
                    ) : tone === "wait" ? (
                      <Clock size={14} />
                    ) : (
                      <Check size={14} strokeWidth={3} />
                    )}
                  </Circle>
                  <strong
                    className={
                      "min-w-0 truncate text-base " + "font-semibold text-[var(--gh-text)]"
                    }
                  >
                    {head?.messageHeadline ?? data.title}
                  </strong>
                  <code className="gh-mono shrink-0 text-xs text-[var(--gh-muted)]">
                    {(head?.oid ?? data.head_oid ?? "").slice(0, 7)}
                  </code>
                </div>
                {!checks.length && (
                  <p className="p-4 text-base text-[var(--gh-muted)]">No checks reported.</p>
                )}
                <div
                  className={
                    "divide-y divide-[var(--gh-border)] " + "border-b border-[var(--gh-border)]"
                  }
                >
                  {groups.map(({ g: text, list }) => (
                    <CheckSuite
                      key={text}
                      name={text}
                      list={list}
                      startOpen={list.some((data) => !PASS.includes(data.state))}
                    />
                  ))}
                </div>
              </section>
            );
          })()}

        {tab === "files" && nodeId && (
          <FilesChanged
            nodeId={nodeId}
            url={url}
            repo={data.repo}
            headOid={data.head_oid}
            base={data.base}
            summary={data.files ?? []}
            threads={threads}
            actions={
              data.state === "OPEN" && (
                <ReviewMenu
                  body={body}
                  setBody={setBody}
                  review={review}
                  setReview={setReview}
                  busy={busy || loading}
                  didApprove={data.viewer_did_approve}
                  onSubmit={async () => {
                    if (await action(review, { body })) {
                      setBody("");
                      return true;
                    }
                    return false;
                  }}
                />
              )
            }
          />
        )}
      </div>
    </div>
  );
}
