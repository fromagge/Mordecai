import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Check, Copy, ExternalLink } from "lucide-react";
import { api } from "@/api/client";
import type { JiraIssue, PullRequest } from "@/types";
import type { SlackMessage } from "@/types/slackConversation";
import type { ExternalAction } from "./unfurl";
import { cn } from "@/lib/util";
import { toast } from "@/components/ui/Dialogs";
import { tabPath, type TabRef } from "@/lib/layout";
import { openSlackAt } from "@/features/slack/slackNotes";
import { useStore } from "@/store/storeContext";
import { ServiceIcon } from "@/components/ui/serviceIcons";

interface Unfurl {
  url?: string;
  title?: string;
  context?: string;
  status?: string;
  author?: string;
  body?: string;
  // The thread a Slack message sits in, read from Slack when its link didn't say.
  thread?: string;
}

const ACCENT: Record<ExternalAction["service"], string> = {
  github: "border-l-zinc-400",
  slack: "border-l-[#e01e5a]",
  jira: "border-l-[#2684ff]",
};
const LABEL: Record<ExternalAction["service"], string> = {
  github: "GitHub",
  slack: "Slack",
  jira: "Jira",
};

function basic(externalAction: ExternalAction): Unfurl {
  if (externalAction.github)
    return {
      url: externalAction.url,
      title: `${externalAction.github.repo.split("/")[1]} #${externalAction.github.number}`,
      context: externalAction.github.repo,
    };
  if (externalAction.jira) return { url: externalAction.url, title: externalAction.jira.key };
  return {
    url: externalAction.url,
    title: externalAction.slack?.channel ? "Slack message" : undefined,
  };
}

// Fills in what the action alone doesn't carry (PR title, issue summary,
// Slack permalink) from the session's node; the card works without it.
async function enrich(nodeId: string, externalAction: ExternalAction): Promise<Unfurl> {
  const basicItem = basic(externalAction);
  if (externalAction.github) {
    const pr = await api.rpc<PullRequest>(nodeId, "github.pr", {
      url: `https://github.com/${externalAction.github.repo}/pull/${externalAction.github.number}`,
    });
    return {
      ...basicItem,
      title: pr.title,
      context: `${pr.repo} #${pr.number}${pr.author ? ` · ${pr.author_name || pr.author}` : ""}`,
      status:
        pr.state === "MERGED"
          ? "Merged"
          : pr.state === "CLOSED"
            ? "Closed"
            : pr.draft
              ? "Draft"
              : "Open",
    };
  }
  if (externalAction.jira) {
    const issue = await api.rpc<JiraIssue & { url?: string }>(nodeId, "jira.issue", {
      key: externalAction.jira.key,
    });
    const url =
      basicItem.url ??
      (issue.url
        ? `${issue.url}${externalAction.jira.commentId ? `?focusedCommentId=${externalAction.jira.commentId}` : ""}`
        : undefined);
    return { ...basicItem, url, title: issue.summary, context: issue.key, status: issue.status };
  }
  if (externalAction.slack) {
    const { channel, ts } = externalAction.slack;
    const [link, chans, msg] = await Promise.all([
      basicItem.url || !ts
        ? Promise.resolve(basicItem.url)
        : api
            .rpc<{ permalink: string }>(nodeId, "slack.permalink", { channel, ts })
            .then((data) => data.permalink)
            .catch(() => undefined),
      api
        .rpc<{ channels: { id: string; name: string; kind: string }[] }>(
          nodeId,
          "slack.channels",
          {},
        )
        .catch(() => ({ channels: [] })),
      // Links found in chat text carry no body: read the message itself.
      externalAction.body || !basicItem.url || !ts
        ? Promise.resolve(undefined)
        : api
            .rpc<{ messages: SlackMessage[] }>(nodeId, "slack.read", { permalink: basicItem.url })
            .then((data) => data.messages?.find((m) => m.ts === ts))
            .catch(() => undefined),
    ]);
    const dataItem = chans.channels?.find((channelItem) => channelItem.id === channel);
    return {
      ...basicItem,
      url: link,
      title: dataItem
        ? dataItem.kind === "im"
          ? dataItem.name
          : `#${dataItem.name}`
        : basicItem.title,
      author: msg ? msg.user_name || msg.bot_name : undefined,
      body: msg?.text || undefined,
      thread: msg?.thread_ts || undefined,
    };
  }
  return basicItem;
}

// Where the card opens inside Mordecai: Slack at the message (thread open), the PR tab, the Jira
// ticket.
function internalTab(
  externalAction: ExternalAction,
  projectId?: string,
  hasSlack?: boolean,
): TabRef | undefined {
  if (!projectId) return undefined;
  if (externalAction.slack?.channel) return hasSlack ? { kind: "slack", id: projectId } : undefined;
  if (externalAction.github)
    return {
      kind: "pr",
      id:
        `${projectId}:` +
        encodeURIComponent(
          `https://github.com/${externalAction.github.repo}/pull/${externalAction.github.number}`,
        ),
    };
  if (externalAction.jira) return { kind: "ticket", id: `${projectId}:${externalAction.jira.key}` };
  return undefined;
}

export default function LinkPreview({
  action: actionItem,
  nodeId,
  projectId,
}: {
  action: ExternalAction;
  nodeId?: string;
  projectId?: string;
}) {
  const store = useStore();
  // Slack opens here only when the chat's node has Slack; otherwise the card goes to slack.com.
  const hasSlack = !!store.state.nodes
    .find((node) => node.id === nodeId)
    ?.features?.includes("slack");
  const tab = internalTab(actionItem, projectId, hasSlack);
  const [info, setInfo] = useState<Unfurl>(() => basic(actionItem));
  const [copied, setCopied] = useState(false);
  const text = info.body ?? actionItem.body;
  const key = JSON.stringify(actionItem);
  useEffect(() => {
    if (!nodeId) return;
    let live = true;
    enrich(nodeId, actionItem)
      .then((unfurl) => live && setInfo(unfurl))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, [nodeId, key]);
  const copy = (event: React.MouseEvent) => {
    event.preventDefault();
    event.stopPropagation();
    if (!info.url) return;
    navigator.clipboard?.writeText(info.url).then(
      () => {
        setCopied(true);
        setTimeout(() => setCopied(false), 1200);
      },
      () => toast("Couldn't copy the link", "error"),
    );
  };
  const body = (
    <>
      <div className="flex items-center gap-1.5 text-2xs text-ink-3">
        <ServiceIcon service={actionItem.service} size={12} className="shrink-0" />
        <span className="shrink-0 whitespace-nowrap font-medium text-ink-2">
          {LABEL[actionItem.service]}
        </span>
        <span>·</span>
        <span className="min-w-0 truncate">
          {actionItem.verb}
          {info.context ? ` ${info.context}` : ""}
        </span>
        {info.status && (
          <span
            className={
              "ml-auto shrink-0 rounded-full border border-line-strong px-1.5 " +
              "text-3xs text-ink-2"
            }
          >
            {info.status}
          </span>
        )}
      </div>
      {info.title && (
        <div className="mt-0.5 truncate text-sm font-medium text-ink group-hover/unfurl:text-info">
          {info.title}
        </div>
      )}
      {text && (
        <div className="mt-1 line-clamp-3 whitespace-pre-wrap break-words text-xs text-ink-2">
          {info.author && <span className="font-medium text-ink">{info.author} </span>}
          {text}
        </div>
      )}
    </>
  );
  const cls = cn(
    "group/unfurl relative block max-w-xl rounded-md border border-line border-l-[3px] " +
      "bg-white/[0.025] py-2 pl-3 pr-16",
    ACCENT[actionItem.service],
  );
  const openInside = () => {
    if (!tab) return;
    store.openTab(tab);
    if (actionItem.slack && projectId)
      openSlackAt(
        projectId,
        actionItem.slack.channel,
        actionItem.slack.ts,
        actionItem.slack.thread ?? info.thread,
      );
  };
  return (
    <div className="relative max-w-xl pt-1" data-unfurl={actionItem.service}>
      {tab || info.url ? (
        <>
          {/* The card opens inside Mordecai (Slack, PRs, Jira tickets); the arrow always goes to
              the site. */}
          {tab ? (
            <Link
              to={tabPath(tab)}
              onClick={openInside}
              className={cn(cls, "transition-colors hover:bg-white/[0.05]")}
              title={`Open in ${LABEL[actionItem.service]} here`}
            >
              {body}
            </Link>
          ) : (
            <a
              href={info.url}
              target="_blank"
              rel="noreferrer"
              className={cn(cls, "transition-colors hover:bg-white/[0.05]")}
              title={`Open ${info.url}`}
            >
              {body}
            </a>
          )}
          <span className="absolute right-2 top-3 flex gap-0.5">
            <button
              type="button"
              className="icon-btn h-6 w-6"
              aria-label="Copy link"
              title="Copy link"
              onClick={copy}
            >
              {copied ? <Check size={12} className="text-ok" /> : <Copy size={12} />}
            </button>
            {info.url && (
              <a
                href={info.url}
                target="_blank"
                rel="noreferrer"
                className="icon-btn h-6 w-6"
                aria-label={`Open on ${LABEL[actionItem.service]}`}
                title={`Open on ${LABEL[actionItem.service]}`}
              >
                <ExternalLink size={12} />
              </a>
            )}
          </span>
        </>
      ) : (
        <div className={cls}>{body}</div>
      )}
    </div>
  );
}
