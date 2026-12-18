import {
  Check,
  ExternalLink,
  GitMerge,
  GitPullRequest,
  GitPullRequestClosed,
  GitPullRequestDraft,
  MessageSquare,
  MessageSquarePlus,
  X,
} from "lucide-react";
import type { PullRequest } from "@/types";
import { GhAvatar, ghLabelStyle, PrLink } from "./PrRow";
import { cn } from "@/lib/util";
import { githubRelativeDate } from "@/lib/format/time";
import { repoName, who } from "./GitHubPage";

function ReviewState({ pullRequest: pullRequest }: { pullRequest: PullRequest }) {
  if (pullRequest.state !== "OPEN") return null;
  if (pullRequest.draft) return <span>Draft</span>;
  if (pullRequest.review === "CHANGES_REQUESTED")
    return <span className="text-[var(--gh-closed)]">Changes requested</span>;
  if (pullRequest.review === "APPROVED") return <span>Approved</span>;
  if (pullRequest.review === "REVIEW_REQUIRED") return <span>Review required</span>;
  return null;
}
function Checks({ pullRequest: pullRequest }: { pullRequest: PullRequest }) {
  if (pullRequest.checks === "SUCCESS")
    return (
      <span title="All checks have passed">
        <Check size={14} className="text-[var(--gh-open)]" />
      </span>
    );
  if (pullRequest.checks === "FAILURE" || pullRequest.checks === "ERROR")
    return (
      <span title="Some checks were not successful">
        <X size={14} className="text-[var(--gh-closed)]" />
      </span>
    );
  if (pullRequest.checks === "PENDING" || pullRequest.checks === "EXPECTED")
    return (
      <span
        title="Some checks haven't completed yet"
        className="mx-1 h-2 w-2 rounded-full bg-[#d29922]"
      />
    );
  return null;
}
// One row of GitHub's pull request list: title, labels inline after it, then the meta line.
export function PrLine({
  projectId,
  pullRequest: pullRequestItem,
  onChat,
}: {
  projectId: string;
  pullRequest: PullRequest;
  onChat: () => void;
}) {
  const Icon =
    pullRequestItem.state === "MERGED"
      ? GitMerge
      : pullRequestItem.state === "CLOSED"
        ? GitPullRequestClosed
        : pullRequestItem.draft
          ? GitPullRequestDraft
          : GitPullRequest;
  const tone =
    pullRequestItem.state === "MERGED"
      ? "text-[var(--gh-done)]"
      : pullRequestItem.state === "CLOSED"
        ? "text-[var(--gh-closed)]"
        : pullRequestItem.draft
          ? "text-[var(--gh-muted)]"
          : "text-[var(--gh-open)]";
  const reviewer =
    pullRequestItem.approvals[0] ??
    pullRequestItem.changes_requested_by[0] ??
    pullRequestItem.requested[0];
  const dot = <span aria-hidden>·</span>;
  return (
    <div
      className={
        "group flex items-start gap-2.5 px-4 py-2 hover:bg-[var(--gh-subtle)] " +
        "max-md:grid max-md:grid-cols-[auto_minmax(0,1fr)] max-md:px-3"
      }
    >
      <Icon size={16} className={cn("mt-1 shrink-0", tone)} />
      <div className="min-w-0 flex-1">
        <PrLink
          projectId={projectId}
          url={pullRequestItem.url}
          className={
            "mr-1 align-middle text-[1rem] font-medium leading-6 " +
            "text-[var(--gh-fg)] hover:text-[var(--gh-accent)]"
          }
        >
          {pullRequestItem.title}
        </PrLink>
        {pullRequestItem.labels?.map((label) => (
          <span
            key={label.name}
            className="gh-label mb-0.5 mr-1 !px-2 align-middle !font-semibold"
            style={ghLabelStyle(label.color)}
          >
            {label.name}
          </span>
        ))}
        {!!pullRequestItem.comments && (
          <PrLink
            projectId={projectId}
            url={pullRequestItem.url}
            className={
              "mt-0.5 hidden items-center gap-1 text-xs text-[var(--gh-muted)] max-md:flex"
            }
          >
            <MessageSquare size={14} />
            {pullRequestItem.comments}
          </PrLink>
        )}
        <div
          className={
            "mt-0.5 flex flex-wrap items-center gap-x-1 gap-y-0.5 text-xs " +
            "text-[var(--gh-muted)]"
          }
        >
          <span>
            {repoName(pullRequestItem.repo)} #{pullRequestItem.number}
          </span>
          <span aria-hidden className="md:hidden">
            ·
          </span>
          <span
            title={new Date(
              pullRequestItem.state === "OPEN" ? pullRequestItem.created : pullRequestItem.updated,
            ).toLocaleString()}
          >
            {pullRequestItem.state === "OPEN" ? (
              <>
                {who(pullRequestItem)} opened {githubRelativeDate(pullRequestItem.created)}
              </>
            ) : (
              <>
                by {who(pullRequestItem)} was{" "}
                {pullRequestItem.state === "MERGED" ? "merged" : "closed"}{" "}
                {githubRelativeDate(pullRequestItem.updated)}
              </>
            )}
          </span>
          {pullRequestItem.state === "OPEN" &&
            (pullRequestItem.draft || pullRequestItem.review) && (
              <>
                {dot}
                <ReviewState pullRequest={pullRequestItem} />
              </>
            )}
          {pullRequestItem.state === "OPEN" && pullRequestItem.checks && (
            <>
              {dot}
              <Checks pullRequest={pullRequestItem} />
            </>
          )}
          {pullRequestItem.state === "OPEN" && pullRequestItem.mergeable === "CONFLICTING" && (
            <>
              {dot}
              <span className="text-[var(--gh-closed)]">Conflicts</span>
            </>
          )}
        </div>
      </div>
      <div className={"flex shrink-0 items-center gap-3 pt-0.5 max-md:hidden"}>
        <button
          className={
            "flex h-6 w-6 items-center justify-center rounded-md max-md:hidden " +
            "text-[var(--gh-muted)] opacity-0 hover:text-[var(--gh-fg)] " +
            "group-hover:opacity-100 [@media(pointer:coarse)]:opacity-100"
          }
          title="Start a chat about this PR"
          aria-label="Start a chat about this PR"
          onClick={onChat}
        >
          <MessageSquarePlus size={14} />
        </button>
        <a
          href={pullRequestItem.url}
          target="_blank"
          rel="noreferrer"
          className={
            "flex h-6 w-6 items-center justify-center rounded-md max-md:hidden " +
            "text-[var(--gh-muted)] opacity-0 hover:text-[var(--gh-fg)] " +
            "group-hover:opacity-100 [@media(pointer:coarse)]:opacity-100"
          }
          aria-label="Open on GitHub"
          title="Open on GitHub"
        >
          <ExternalLink size={13} />
        </a>
        <span className="w-10 max-md:w-auto">
          {!!pullRequestItem.comments && (
            <PrLink
              projectId={projectId}
              url={pullRequestItem.url}
              className={
                "flex items-center gap-1 text-xs text-[var(--gh-muted)] " +
                "hover:text-[var(--gh-accent)]"
              }
            >
              <MessageSquare size={14} />
              {pullRequestItem.comments}
            </PrLink>
          )}
        </span>
        <span className="w-5 max-md:w-auto">
          {reviewer && <GhAvatar login={reviewer} size={20} title={reviewer} />}
        </span>
      </div>
    </div>
  );
}
