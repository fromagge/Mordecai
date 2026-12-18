import { useEffect, useRef, useState } from "react";
import { api } from "@/api/client";
import { cn } from "@/lib/util";
import { type SlackChannel, type SlackMessage } from "@/types/slackConversation";
import { mpimName, activity } from "@/features/slack/conversationNames";
import { Photo, PresenceDot } from "@/features/slack/Avatars";
import { dmWhen } from "@/features/slack/slackFormat";
import { Mrkdwn } from "@/features/slack/Mrkdwn";

/** One DM in the Direct messages list; its last message loads once the row scrolls into view. */
export function DmRow({
  nodeId,
  slackChannel: slackChannel,
  me,
  active,
  presence,
  onOpen,
}: {
  nodeId: string;
  slackChannel: SlackChannel;
  me?: string;
  active?: boolean;
  presence?: string;
  onOpen: (slackChannel: SlackChannel) => void;
}) {
  const row = useRef<HTMLLIElement>(null);
  const [slackMessage, setM] = useState<SlackMessage | null | undefined>(() =>
    dmPreviews.get(`${nodeId}:${slackChannel.id}`),
  );
  useEffect(() => {
    const el = row.current;
    if (
      !el ||
      (slackMessage !== undefined &&
        slackChannel.latest === dmPreviewAt.get(`${nodeId}:${slackChannel.id}`))
    )
      return;
    let live = true;
    const io = new IntersectionObserver(
      (seen) => {
        if (!seen.some((intersectionObserverEntry) => intersectionObserverEntry.isIntersecting))
          return;
        io.disconnect();
        api
          .rpc<{ messages: SlackMessage[] }>(nodeId, "slack.history", {
            channel: slackChannel.id,
            limit: 1,
          })
          .then((data) => {
            const slackMessage = data.messages?.[0] ?? null;
            dmPreviews.set(`${nodeId}:${slackChannel.id}`, slackMessage);
            dmPreviewAt.set(`${nodeId}:${slackChannel.id}`, slackChannel.latest);
            if (live) setM(slackMessage);
          })
          .catch(() => {
            if (live) setM(null);
          });
      },
      { rootMargin: "200px" },
    );
    io.observe(el);
    return () => {
      live = false;
      io.disconnect();
    };
  }, [nodeId, slackChannel.id, slackChannel.latest]);
  const name =
    slackChannel.kind === "im"
      ? slackChannel.name + (slackChannel.self ? " (you)" : "")
      : mpimName(slackChannel);
  const strong = slackChannel.unread || !!slackChannel.mentions;
  const who =
    slackMessage &&
    (slackMessage.user_name === me
      ? "You"
      : slackChannel.kind === "mpim"
        ? slackMessage.user_name
        : undefined);
  const first = slackChannel.members?.[0];
  return (
    <li ref={row}>
      <button
        className={cn(
          "flex w-full items-start gap-3 px-4 py-3 text-left max-md:px-3",
          active ? "bg-[#1164a3]/30" : "hover:bg-[var(--sk-hover)]",
        )}
        aria-current={active || undefined}
        onClick={() => onOpen(slackChannel)}
      >
        {slackChannel.kind === "mpim" ? (
          <span className="relative h-[36px] w-[36px] shrink-0">
            <Photo
              name={first?.name ?? name}
              image={first?.image_48}
              className="absolute left-0 top-0 h-[26px] w-[26px] rounded-[6px] text-[0.55rem]"
            />
            {!!slackChannel.members?.length && (
              <span
                className={
                  "absolute bottom-0 right-0 flex h-[22px] w-[22px] items-center justify-center " +
                  "rounded-[6px] bg-[#3a3d42] text-[0.65rem] font-bold text-[var(--sk-strong)] " +
                  "ring-2 ring-[var(--sk-main)]"
                }
              >
                {slackChannel.members.length}
              </span>
            )}
          </span>
        ) : (
          <span className="relative h-[36px] w-[36px] shrink-0">
            <Photo
              name={slackChannel.name}
              image={slackChannel.image}
              className="sk-avatar h-[36px] w-[36px] shrink-0 rounded-[8px] text-xs"
            />
            <PresenceDot state={presence} />
          </span>
        )}
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span
              className={cn(
                "sk-msg min-w-0 flex-1 truncate",
                strong ? "font-black text-[var(--sk-strong)]" : "font-bold text-[var(--sk-text)]",
              )}
            >
              {name}
            </span>
            {!!slackChannel.mentions && <span className="sk-badge">{slackChannel.mentions}</span>}
            <span className="shrink-0 text-[0.8125rem] text-[var(--sk-muted)]">
              {dmWhen(activity(slackChannel))}
            </span>
          </span>
          <span
            className={cn(
              "sk-msg mt-0.5 line-clamp-2 break-words",
              strong ? "text-[var(--sk-strong)]" : "text-[var(--sk-muted)]",
            )}
          >
            {slackMessage === undefined ? (
              <span className="skeleton inline-block h-3 w-48 align-middle" />
            ) : slackMessage ? (
              <>
                {who && <span>{who}: </span>}
                {slackMessage.text.trim() ? (
                  <Mrkdwn text={slackMessage.text.replace(/\s*\n+\s*/g, " ")} />
                ) : slackMessage.files?.length ? (
                  `📎 ${slackMessage.files[0].name}`
                ) : (
                  ""
                )}
              </>
            ) : null}
          </span>
        </span>
      </button>
    </li>
  );
}
const dmPreviews = new Map<string, SlackMessage | null>();
const dmPreviewAt = new Map<string, string | undefined>();
