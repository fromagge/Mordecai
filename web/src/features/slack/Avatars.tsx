import { useState } from "react";
import { Hash, Lock, Users } from "lucide-react";
import { cn } from "@/lib/util";
import { type SlackChannel } from "@/types/slackConversation";
import { Initials } from "@/features/slack/prCells";

export function ChannelIcon({
  slackChannel: slackChannel,
  className,
}: {
  slackChannel: SlackChannel;
  className?: string;
}) {
  if (slackChannel.kind === "im")
    return (
      <Photo
        name={slackChannel.name}
        image={slackChannel.image}
        className={cn("h-4 w-4 !rounded-[4px] text-[0.5rem]", className)}
      />
    );
  // Slack shows a group DM as a tile with how many other people are in it.
  if (slackChannel.kind === "mpim")
    return slackChannel.members?.length ? (
      <span
        className={cn(
          "inline-flex h-[1.1rem] w-[1.1rem] shrink-0 items-center justify-center " +
            "rounded-[4px] bg-[var(--sk-tint2)] text-[0.6rem] font-bold tabular-nums",
          className,
        )}
      >
        {slackChannel.members.length}
      </span>
    ) : (
      <Users size={15} className={cn("shrink-0 opacity-70", className)} />
    );
  if (slackChannel.kind === "private")
    return <Lock size={14} className={cn("shrink-0 opacity-70", className)} />;
  return <Hash size={15} className={cn("shrink-0 opacity-70", className)} />;
}
export function Photo({
  name,
  image,
  className,
}: {
  name: string;
  image?: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);
  return image && !failed ? (
    <img
      src={image}
      alt=""
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={cn("shrink-0 object-cover", className)}
    />
  ) : (
    <Initials name={name} className={cn("ring-0", className)} />
  );
}
export function Avatar({
  name,
  image,
  size = "md",
}: {
  name: string;
  image?: string;
  size?: "sm" | "md" | "lg";
}) {
  const [failed, setFailed] = useState(false);
  const cls =
    size === "sm"
      ? "h-[24px] w-[24px] rounded-[5px]"
      : size === "lg"
        ? "h-[100px] w-[100px] rounded-[10px] text-[2.5rem]"
        : "sk-avatar h-[36px] w-[36px] rounded-[8px]";
  return image && !failed ? (
    <img
      src={image}
      alt={name}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className={cn("shrink-0 object-cover", cls)}
    />
  ) : (
    <Initials
      name={name}
      className={cn(
        size !== "lg" && "text-xs",
        "ring-0 !rounded-[8px]",
        size === "sm" && "!rounded-[5px]",
        cls,
      )}
    />
  );
}
/** Slack's online dot for the bottom-right corner of a relatively positioned avatar. */
export function PresenceDot({ state, className }: { state?: string; className?: string }) {
  if (!state) return null;
  return (
    <span
      data-testid="presence-dot"
      data-presence={state}
      title={state === "active" ? "Active" : "Away"}
      className={cn(
        "pointer-events-none absolute -bottom-[3px] -right-[3px] h-[11px] w-[11px] rounded-full " +
          "ring-2 ring-[var(--sk-main)]",
        state === "active"
          ? "bg-[#2bac76]"
          : "border-2 border-[var(--sk-muted)] bg-[var(--sk-main)]",
        className,
      )}
    />
  );
}
