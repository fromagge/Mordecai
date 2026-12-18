import { type SlackChannel } from "@/types/slackConversation";
import { mpimName } from "./conversationNames";
import { Avatar, ChannelIcon } from "./Avatars";

/** The top of a conversation's history, worded and laid out like Slack's. */
export function ConversationIntro({ channel }: { channel: SlackChannel }) {
  const name = mpimName(channel);
  if (channel.kind === "im")
    return (
      <div className="px-5 pb-4 pt-10 max-md:px-3">
        <div className="flex items-center gap-4">
          <Avatar name={name} image={channel.image} size="lg" />
          <span className="text-[1.125rem] font-black text-[var(--sk-strong)]">
            {name}
            {channel.self ? " (you)" : ""}
          </span>
        </div>
        <p className="sk-msg mt-4 text-[var(--sk-text)]">
          {channel.self ? (
            <>
              This is your space. Draft messages, list your to-dos, or keep links and files handy.
              You can also talk to yourself here, but please bear in mind you'll have to supply both
              sides of the conversation.
            </>
          ) : (
            <>
              This conversation is just between <span className="sk-mention">@{name}</span> and you.
              Check out their profile to learn more about them.
            </>
          )}
        </p>
      </div>
    );
  return (
    <div className="px-5 pb-4 pt-10 max-md:px-3">
      <div className="flex items-center gap-2 text-[1.375rem] font-black text-[var(--sk-strong)]">
        <ChannelIcon slackChannel={channel} className="h-6 w-6" />
        {name}
      </div>
      <p className="sk-msg mt-2 text-[var(--sk-text)]">
        {channel.kind === "mpim" ? (
          <>
            This is the very beginning of your direct message history with{" "}
            {(channel.members ?? []).map((data, i, all) => (
              <span key={data.id}>
                <span className="sk-mention">@{data.name}</span>
                {i < all.length - 2 ? ", " : i === all.length - 2 ? " and " : ""}
              </span>
            ))}
            .
          </>
        ) : (
          <>
            This is the very beginning of the <span className="sk-mention">#{name}</span> channel.
            {channel.topic ? ` ${channel.topic}` : ""}
          </>
        )}
      </p>
    </div>
  );
}
