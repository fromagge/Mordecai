import { ChevronDown } from "lucide-react";
import { type SlackMessage } from "@/types/slackConversation";
import { type LinkAction, MessageRow } from "@/features/slack/MessageRow";
import { fmtDay } from "@/features/slack/slackFormat";
import { useOutbox } from "@/features/slack/slackOutbox";

export function MessageList({
  messages: loaded,
  outboxFor,
  onThread,
  onChat,
  onLink,
  lastRead,
  days = true,
  openThread,
}: {
  openThread?: string;
  lastRead?: string;
  messages: SlackMessage[];
  onThread?: (slackMessage: SlackMessage) => void;
  onChat: (slackMessage: SlackMessage) => void;
  onLink?: (slackMessage: SlackMessage, kind: LinkAction) => void;
  days?: boolean;
  // also show what I've sent here that Slack hasn't confirmed yet (threadTs: a thread's replies)
  outboxFor?: { channel: string; threadTs?: string };
}) {
  const pending = useOutbox(outboxFor?.channel ?? "", outboxFor?.threadTs, loaded);
  const messages = outboxFor && pending.length ? [...loaded, ...pending] : loaded;
  const groups: { day: string; rows: { m: SlackMessage; compact: boolean; unread: boolean }[] }[] =
    [];
  let prev: SlackMessage | undefined;
  messages.forEach((message, index) => {
    const day = fmtDay(message.ts);
    const newDay = !prev || fmtDay(prev.ts) !== day;
    const unread =
      !!lastRead &&
      !message.pending &&
      Number(message.ts) > Number(lastRead) &&
      (index === 0 || Number(messages[index - 1].ts) <= Number(lastRead));
    const author = message.user || message.user_name;
    const compact =
      !newDay &&
      !unread &&
      !message.subtype &&
      !prev?.subtype &&
      !!author &&
      author === (prev?.user || prev?.user_name) &&
      Number(message.ts) - Number(prev!.ts) < 300;
    prev = message;
    if (!groups.length || (days && newDay)) groups.push({ day, rows: [] });
    groups[groups.length - 1].rows.push({ m: message, compact, unread });
  });
  return (
    <>
      {groups.map((group) => (
        <section key={group.day + group.rows[0].m.ts} className="relative">
          {days && (
            <>
              <div className="mx-5 mt-4 h-px bg-[var(--sk-line)] max-md:mx-3" />
              <div
                className={
                  "pointer-events-none sticky top-1 z-10 -mt-3.5 mb-1 flex " + "justify-center"
                }
              >
                <span
                  className={
                    "pointer-events-auto inline-flex h-7 items-center gap-1 rounded-full border " +
                    "border-[rgba(121,124,129,0.3)] bg-[var(--sk-main)] px-4 text-[0.8125rem] " +
                    "font-bold text-[var(--sk-text)]"
                  }
                >
                  {group.day}
                  <ChevronDown size={12} />
                </span>
              </div>
            </>
          )}
          {group.rows.map(({ m: slackMessageItem, compact, unread }) => (
            <div key={slackMessageItem.pending?.id ?? slackMessageItem.ts}>
              {unread && (
                <div className="relative my-2 flex items-center pl-5 max-md:pl-3">
                  <div className="h-px flex-1 bg-[var(--sk-red)]" />
                  <span
                    data-unread
                    className={
                      "rounded-l-sm bg-[var(--sk-main)] pl-1.5 pr-5 text-3xs font-bold " +
                      "leading-4 text-[var(--sk-red)] max-md:pr-3"
                    }
                  >
                    New
                  </span>
                </div>
              )}
              <MessageRow
                slackMessage={slackMessageItem}
                compact={compact}
                open={
                  !!openThread && (slackMessageItem.thread_ts ?? slackMessageItem.ts) === openThread
                }
                onThread={onThread && (() => onThread(slackMessageItem))}
                onChat={() => onChat(slackMessageItem)}
                onLink={onLink && ((kind) => onLink(slackMessageItem, kind))}
              />
            </div>
          ))}
        </section>
      ))}
    </>
  );
}
