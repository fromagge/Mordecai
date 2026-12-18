import { useEffect, useState } from "react";
import { ExternalLink } from "lucide-react";
import { Link } from "react-router-dom";
import { api } from "@/api/client";
import type { SlackMessage } from "@/types/slackConversation";
import type { ExternalAction } from "./unfurl";
import { Avatar } from "@/features/slack/Avatars";
import { Mrkdwn } from "@/features/slack/Mrkdwn";
import { openSlackAt } from "@/features/slack/slackNotes";
import { tabPath } from "@/lib/layout";
import { useStore } from "@/store/storeContext";
import { SlackIcon } from "@/components/ui/BrandIcons";

interface Quote {
  msg?: SlackMessage;
  channel?: string;
}
// A message read once stays read: the transcript remounts rows as it scrolls.
const cache = new Map<string, Quote>();

function when(ts: string) {
  return new Date(Number(ts) * 1000).toLocaleString([], {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

// The Slack message a chat was started from, shown as the message itself (face, name, time,
// text) in place of its link. Without the node's Slack it falls back to the link.
export default function SlackQuote({
  action,
  nodeId,
  projectId,
}: {
  action: ExternalAction;
  nodeId?: string;
  projectId?: string;
}) {
  const store = useStore();
  const hasSlack = !!store.state.nodes
    .find((node) => node.id === nodeId)
    ?.features?.includes("slack");
  const slack = action.slack!;
  const key = `${nodeId}|${action.url}`;
  const [quote, setQuote] = useState<Quote | undefined>(() => cache.get(key));
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!nodeId || cache.has(key)) return;
    let live = true;
    Promise.all([
      api
        .rpc<{ messages: SlackMessage[] }>(nodeId, "slack.read", { permalink: action.url })
        .then((data) => data.messages?.find((m) => m.ts === slack.ts)),
      api
        .rpc<{ channels: { id: string; name: string; kind: string }[] }>(
          nodeId,
          "slack.channels",
          {},
        )
        .catch(() => ({ channels: [] })),
    ])
      .then(([msg, chans]) => {
        const chan = chans.channels.find((c) => c.id === slack.channel);
        const next = {
          msg,
          channel: chan ? (chan.kind === "im" ? chan.name : `#${chan.name}`) : undefined,
        };
        cache.set(key, next);
        if (live) setQuote(next);
      })
      .catch(() => live && setQuote({}));
    return () => {
      live = false;
    };
  }, [key]);
  const msg = quote?.msg;
  const name = msg?.user_name || msg?.bot_name || "Slack";
  const long = (msg?.text.length ?? 0) > 400 || (msg?.text.split("\n").length ?? 0) > 6;
  const header = (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-2">
      <span className="text-sm font-semibold text-ink">{msg ? name : "Slack message"}</span>
      {msg && <span className="shrink-0 text-2xs text-ink-3">{when(msg.ts)}</span>}
      {quote?.channel && (
        <span className="min-w-0 truncate text-2xs text-ink-3">{quote.channel}</span>
      )}
    </div>
  );
  const inside =
    projectId && hasSlack ? { to: tabPath({ kind: "slack", id: projectId }) } : undefined;
  return (
    <div
      data-unfurl="slack"
      className="group/slack flex max-w-xl gap-2.5 rounded-md border border-line border-l-[3px] border-l-[#e01e5a] bg-white/[0.025] px-3 py-2.5 font-sans"
    >
      {msg ? (
        <Avatar name={name} image={msg.user_image} size="md" />
      ) : (
        <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-white/[0.06]">
          <SlackIcon size={16} />
        </span>
      )}
      <div className="min-w-0 flex-1">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            {inside ? (
              <Link
                {...inside}
                className="block min-w-0 hover:underline"
                title="Open in Slack here"
                onClick={() => {
                  store.openTab({ kind: "slack", id: projectId! });
                  openSlackAt(projectId!, slack.channel, slack.ts, slack.thread ?? msg?.thread_ts);
                }}
              >
                {header}
              </Link>
            ) : (
              header
            )}
          </div>
          <a
            href={action.url}
            target="_blank"
            rel="noreferrer"
            className="shrink-0 text-ink-3 hover:text-ink"
            title="Open on slack.com"
          >
            <ExternalLink size={13} />
          </a>
        </div>
        {msg ? (
          <div
            className={
              "mt-0.5 break-words text-sm text-ink-2 " +
              (long && !open
                ? "max-h-32 overflow-hidden [mask-image:linear-gradient(#000_70%,transparent)]"
                : "")
            }
          >
            <Mrkdwn text={msg.text} />
          </div>
        ) : (
          <div className="mt-0.5 truncate text-xs text-ink-3">
            {quote ? action.url : "Loading…"}
          </div>
        )}
        {long && (
          <button
            className="mt-1 text-2xs text-ink-3 hover:text-ink"
            onClick={() => setOpen((v) => !v)}
          >
            {open ? "Show less" : "Show more"}
          </button>
        )}
      </div>
    </div>
  );
}
