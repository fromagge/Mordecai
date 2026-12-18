import { Link } from "react-router-dom";
import { tabPath } from "@/lib/layout";
import { useEffect, useState } from "react";
import {
  Check,
  CircleDot,
  ExternalLink,
  GitMerge,
  GitPullRequest,
  GitPullRequestDraft,
  Loader2,
  MessageSquarePlus,
  Users,
  X,
} from "lucide-react";
import { api } from "@/api/client";
import type { PullRequest } from "@/types";
import { cn } from "@/lib/util";
import { agoCompact } from "@/lib/format/time";
import { useStore } from "@/store/storeContext";

export function PrLink({
  url,
  projectId,
  children,
  className,
}: {
  url: string;
  projectId: string;
  children: React.ReactNode;
  className?: string;
}) {
  const store = useStore();
  const tab = { kind: "pr" as const, id: `${projectId}:${encodeURIComponent(url)}` };
  return (
    <Link to={tabPath(tab)} onClick={() => store.openTab(tab)} className={className}>
      {children}
    </Link>
  );
}

const loginInitials = (text: string) =>
  text
    .replace(/[-_](gamma|delta|aegp)$/i, "")
    .split(/[\s._-]+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((text) => text[0]!.toUpperCase())
    .join("") || "?";

// App avatars GitHub serves from /in/<app id>, for bots whose login doesn't map to a user avatar.
const APP_AVATARS: Record<string, string> = {
  "github-actions": "https://avatars.githubusercontent.com/in/15368?s=80&v=4",
};

export function GhAvatar({
  login,
  size = 20,
  className,
  title,
  src,
}: {
  login: string;
  size?: number;
  className?: string;
  title?: string;
  src?: string;
}) {
  const [bad, setBad] = useState(false);
  src ||= APP_AVATARS[login.replace(/\[bot\]$/, "")];
  const style = { width: size, height: size };
  if (login.startsWith("@"))
    return (
      <span
        title={title ?? `Team ${login}`}
        style={style}
        className={cn(
          "gh-av inline-flex shrink-0 items-center justify-center rounded-full " +
            "bg-white/[0.08] text-zinc-300",
          className,
        )}
      >
        <Users size={size * 0.6} />
      </span>
    );
  if (bad || !/^[\w-]+$/.test(login))
    return (
      <span
        title={title ?? login}
        style={{ ...style, fontSize: size * 0.42 }}
        className={cn(
          "gh-av inline-flex shrink-0 items-center justify-center rounded-full " +
            "bg-white/[0.08] font-semibold text-zinc-300",
          className,
        )}
      >
        {loginInitials(login)}
      </span>
    );
  return (
    <img
      src={src || `https://avatars.githubusercontent.com/${login}?s=${size * 3}`}
      alt=""
      title={title ?? login}
      style={style}
      loading="lazy"
      onError={() => setBad(true)}
      className={cn(
        "gh-av inline-block shrink-0 bg-white/[0.1]",
        src?.includes("/in/") ? "rounded-md" : "rounded-full",
        className,
      )}
    />
  );
}

// GitHub's dark-theme label colors: text is the label's hue, lightened by how far the color sits
// below 0.6 perceived lightness.
export function ghLabelStyle(hex: string) {
  const count = parseInt(hex, 16) || 0;
  const [countItem, currentCount, otherCount] = [
    (count >> 16) & 255,
    (count >> 8) & 255,
    count & 255,
  ];
  const perceived = (countItem * 0.2126 + currentCount * 0.7152 + otherCount * 0.0722) / 255;
  const max = Math.max(countItem, currentCount, otherCount) / 255,
    min = Math.min(countItem, currentCount, otherCount) / 255,
    count2 = max - min,
    count3 = (max + min) / 2;
  const count4 = count2 === 0 ? 0 : count2 / (1 - Math.abs(2 * count3 - 1));
  const count5 =
    count2 === 0
      ? 0
      : max === countItem / 255
        ? 60 * (((currentCount - otherCount) / 255 / count2) % 6)
        : max === currentCount / 255
          ? 60 * ((otherCount - countItem) / 255 / count2 + 2)
          : 60 * ((countItem - currentCount) / 255 / count2 + 4);
  const light = count3 * 100 + Math.max(0, (0.6 - perceived) * 100);
  const hsl = `${Math.round(count5 < 0 ? count5 + 360 : count5)} ${(count4 * 100).toFixed(1)}% ${light.toFixed(1)}%`;
  return {
    color: `hsl(${hsl})`,
    background: `rgb(${countItem} ${currentCount} ${otherCount} / 0.18)`,
    borderColor: `hsl(${hsl} / 0.3)`,
  };
}

export function prKey(url: string) {
  const matchItem = url.match(/github\.com\/[^/]+\/([^/]+)\/pull\/(\d+)/);
  return matchItem ? `${matchItem[1]} #${matchItem[2]}` : url;
}

export function PrBadges({ pr }: { pr: PullRequest }) {
  const pill = "inline-flex h-[1.125rem] items-center gap-1 rounded px-1.5 text-3xs font-medium";
  if (pr.state === "MERGED")
    return (
      <span className={cn(pill, "bg-violet-500/15 text-violet-300")}>
        <GitMerge size={10} />
        Merged
      </span>
    );
  if (pr.state === "CLOSED")
    return <span className={cn(pill, "bg-zinc-500/15 text-zinc-400")}>Closed</span>;
  return (
    <span className="flex flex-wrap items-center gap-1">
      {pr.draft && <span className={cn(pill, "bg-zinc-500/15 text-zinc-400")}>Draft</span>}
      {pr.ready_to_merge && (
        <span className={cn(pill, "bg-emerald-500/15 text-emerald-300")}>
          <GitMerge size={10} />
          Ready to merge
        </span>
      )}
      {!pr.ready_to_merge && pr.review === "APPROVED" && (
        <span className={cn(pill, "bg-emerald-500/10 text-emerald-300/90")}>
          <Check size={10} />
          Approved{pr.approvals.length > 1 ? ` ×${pr.approvals.length}` : ""}
        </span>
      )}
      {pr.review === "CHANGES_REQUESTED" && (
        <span
          className={cn(pill, "bg-red-500/15 text-red-300")}
          title={pr.changes_requested_by.join(", ")}
        >
          Changes requested
        </span>
      )}
      {pr.review === "REVIEW_REQUIRED" && !pr.draft && (
        <span
          className={cn(pill, "bg-amber-500/10 text-amber-300")}
          title={pr.requested.length ? `Waiting on ${pr.requested.join(", ")}` : undefined}
        >
          Needs review
        </span>
      )}
      {pr.checks === "FAILURE" || pr.checks === "ERROR" ? (
        <span className={cn(pill, "bg-red-500/15 text-red-300")}>
          <X size={10} />
          Checks failing
        </span>
      ) : pr.checks === "PENDING" || pr.checks === "EXPECTED" ? (
        <span className={cn(pill, "bg-amber-500/10 text-amber-300")}>
          <Loader2 size={10} className="animate-spin" />
          Checks running
        </span>
      ) : null}
      {pr.mergeable === "CONFLICTING" && (
        <span className={cn(pill, "bg-red-500/15 text-red-300")}>Conflicts</span>
      )}
    </span>
  );
}

export function PrRow({
  pr,
  onChat,
  extra,
  compact,
  projectId,
}: {
  projectId: string;
  pr: PullRequest;
  onChat?: () => void;
  extra?: React.ReactNode;
  compact?: boolean;
}) {
  const Icon = pr.state === "MERGED" ? GitMerge : pr.draft ? GitPullRequestDraft : GitPullRequest;
  const tone =
    pr.state === "MERGED"
      ? "text-violet-400"
      : pr.state === "CLOSED"
        ? "text-zinc-500"
        : pr.draft
          ? "text-zinc-500"
          : "text-emerald-400";
  return (
    <div
      className={cn(
        "group flex items-start gap-2.5 hover:bg-white/[0.02]",
        compact ? "px-1 py-1.5" : "px-4 py-2.5 max-md:px-3",
      )}
    >
      <Icon size={14} className={cn("mt-0.5 shrink-0", tone)} />
      <div className="min-w-0 flex-1">
        <PrLink
          projectId={projectId}
          url={pr.url}
          className={
            "flex min-w-0 items-baseline gap-1.5 hover:underline " +
            "decoration-white/20 underline-offset-2"
          }
        >
          <span className={cn("min-w-0 truncate text-zinc-100", compact ? "text-xs" : "text-sm")}>
            {pr.title}
          </span>
        </PrLink>
        <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-2xs text-ink-3">
          <span className="font-mono">
            {pr.repo.split("/")[1]} #{pr.number}
          </span>
          {!compact && <span>{pr.author_name || pr.author}</span>}
          <span>{agoCompact(pr.updated)}</span>
          <PrBadges pr={pr} />
          {extra}
        </div>
      </div>
      <a
        href={pr.url}
        target="_blank"
        rel="noreferrer"
        className="icon-btn h-6 w-6 shrink-0"
        aria-label="Open on GitHub"
      >
        <ExternalLink size={11} />
      </a>
      {onChat && (
        <button
          className={
            "icon-btn h-6 w-6 shrink-0 opacity-0 " +
            "group-hover:opacity-100 " +
            "[@media(pointer:coarse)]:opacity-100"
          }
          title="Start a chat about this PR"
          aria-label="Start a chat about this PR"
          onClick={onChat}
        >
          <MessageSquarePlus size={13} />
        </button>
      )}
    </div>
  );
}

export function LivePr({
  nodeId,
  url,
  kind,
  onChat,
  compact,
  extra,
  projectId,
}: {
  projectId: string;
  nodeId: string;
  url: string;
  kind?: string;
  onChat?: (pr: PullRequest) => void;
  compact?: boolean;
  extra?: React.ReactNode;
}) {
  const [pr, setPr] = useState<PullRequest | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    api
      .rpc<PullRequest>(nodeId, "github.pr", { url })
      .then((pullRequest) => live && setPr(pullRequest))
      .catch(() => live && setPr(null));
    return () => {
      live = false;
    };
  }, [nodeId, url]);
  if (pr)
    return (
      <PrRow
        projectId={projectId}
        pr={pr}
        compact={compact}
        onChat={onChat ? () => onChat(pr) : undefined}
        extra={
          <>
            {kind === "created" && <span className="text-ink-3">Opened in this chat</span>}
            {extra}
          </>
        }
      />
    );
  return (
    <div
      className={cn(
        "flex items-center gap-2.5 text-xs text-zinc-300",
        compact ? "px-1 py-1.5" : "px-4 py-2.5",
      )}
    >
      {pr === undefined ? (
        <Loader2 size={13} className="animate-spin text-ink-4" />
      ) : (
        <CircleDot size={13} className="text-ink-4" />
      )}
      <PrLink projectId={projectId} url={url} className="font-mono hover:underline">
        {prKey(url)}
      </PrLink>
      {extra}
      <a
        href={url}
        target="_blank"
        rel="noreferrer"
        className="icon-btn ml-auto h-6 w-6 shrink-0"
        aria-label="Open on GitHub"
      >
        <ExternalLink size={11} />
      </a>
    </div>
  );
}
