import { useEffect, useState } from "react";
import { Link2, Mail, MessageSquare, MoreVertical, Phone, X } from "lucide-react";
import { api } from "@/api/client";
import { toast } from "@/components/ui/Dialogs";
import { cn } from "@/lib/util";
import { menuBelow } from "@/components/ui/ContextMenu";
import {
  type ProfileRef,
  type SlackChannel,
  type SlackPerson,
  type SlackProfile,
} from "@/types/slackConversation";
import { PaneHeader } from "@/features/slack/PaneParts";
import { ChannelIcon } from "@/features/slack/Avatars";
import { mpimName } from "@/features/slack/conversationNames";
import { Emoji } from "@/features/slack/emoji";
import { Initials } from "@/features/slack/prCells";

/** Slack's Profile panel: 256px photo, name, status, actions, contact details and recent DMs. */
export function ProfilePane({
  nodeId,
  who,
  channels,
  onClose,
  onOpen,
  onPerson,
}: {
  nodeId: string;
  who: ProfileRef;
  channels: SlackChannel[];
  onClose: () => void;
  onOpen: (slackChannel: SlackChannel) => void;
  onPerson?: (slackPerson: SlackPerson) => void;
}) {
  const [slackProfile, setP] = useState<SlackProfile | null>(null);
  useEffect(() => {
    let live = true;
    setP(null);
    if (who.id)
      api.rpc<SlackProfile>(nodeId, "slack.profile", { id: who.id }).then(
        (slackProfile) => {
          if (live) setP(slackProfile);
        },
        () => {
          if (live) setP({ id: who.id! });
        },
      );
    return () => {
      live = false;
    };
  }, [nodeId, who.id]);
  const name = slackProfile?.real_name || slackProfile?.display_name || who.name;
  const photo =
    slackProfile?.image_512 ||
    who.image?.replace(/_(48|72|192)\.(png|jpe?g)$/, "_512.$2") ||
    slackProfile?.image_48;
  const dms = channels.filter(
    (channel) =>
      (channel.kind === "im" && (channel.name === who.name || channel.name === name)) ||
      (channel.kind === "mpim" &&
        channel.members?.some((member) => member.id === who.id || member.name === who.name)),
  );
  const direct = dms.find(
    (slackChannel) =>
      slackChannel.kind === "im" && (!who.id || !slackChannel.user || slackChannel.user === who.id),
  );
  const local = slackProfile?.tz
    ? new Date().toLocaleTimeString([], {
        hour: "numeric",
        minute: "2-digit",
        timeZone: slackProfile.tz,
      })
    : "";
  const section = "border-t border-[var(--sk-line)] px-5 py-4";
  return (
    <aside
      aria-label="Profile"
      className={
        "sk-pane flex min-h-0 w-[38%] min-w-[23rem] max-w-[46rem] shrink-0 flex-col border-l " +
        "border-[var(--sk-line)] bg-[var(--sk-main)] max-md:absolute max-md:inset-0 " +
        "max-md:z-30 max-md:w-full max-md:max-w-none"
      }
    >
      <PaneHeader
        actions={
          <button className="sk-icon-btn" aria-label="Close profile" onClick={onClose}>
            <X size={18} />
          </button>
        }
      >
        <h1 className="text-[1.125rem] font-black leading-6 text-[var(--sk-text)]">Profile</h1>
      </PaneHeader>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <div className="flex justify-center px-5 pt-5">
          <div className="relative h-64 w-64 overflow-hidden rounded-[12px] bg-[var(--sk-tint2)]">
            {photo ? (
              <img
                src={photo}
                alt={name}
                className="h-full w-full object-cover"
                referrerPolicy="no-referrer"
              />
            ) : (
              <Initials name={name} className="!h-full !w-full !rounded-none text-6xl" />
            )}
            {slackProfile?.external && slackProfile.org && (
              <div
                className={
                  "absolute inset-x-0 bottom-0 flex items-center gap-1.5 bg-black/60 px-3 py-2 " +
                  "text-[0.8125rem] font-black text-white"
                }
              >
                {slackProfile.org}
              </div>
            )}
          </div>
        </div>
        <div className="px-5 pb-5 pt-4">
          <div className="text-[1.375rem] font-black leading-[1.875rem] text-[var(--sk-text)]">
            {name}
          </div>
          {slackProfile?.title && (
            <div className="text-[0.9375rem] text-[var(--sk-text)]">{slackProfile.title}</div>
          )}
          {slackProfile?.pronouns && (
            <div className="text-[0.9375rem] text-[var(--sk-muted)]">{slackProfile.pronouns}</div>
          )}
          {(slackProfile?.presence || slackProfile?.status_text || slackProfile?.status_emoji) && (
            <div className="mt-2 flex items-center gap-2 text-[0.9375rem] text-[var(--sk-text)]">
              {slackProfile?.presence && (
                <span
                  className={cn(
                    "h-2.5 w-2.5 rounded-full",
                    slackProfile.presence === "active"
                      ? "bg-[#2bac76]"
                      : "border-2 border-[var(--sk-muted)]",
                  )}
                />
              )}
              {slackProfile?.status_emoji && (
                <Emoji name={slackProfile.status_emoji.replace(/:/g, "")} />
              )}
              <span>
                {slackProfile?.status_text ||
                  (slackProfile?.presence === "active"
                    ? "Active"
                    : slackProfile?.presence === "away"
                      ? "Away"
                      : "")}
              </span>
            </div>
          )}
          {local && (
            <div className="mt-1 flex items-center gap-2 text-[0.9375rem] text-[var(--sk-text)]">
              <span className="text-[var(--sk-muted)]">🕘</span>
              {local} local time
            </div>
          )}
          <div className="mt-4 flex gap-2">
            <button
              className={
                "inline-flex h-9 flex-1 items-center justify-center gap-1.5 rounded-[8px] " +
                "border border-[var(--sk-outline)] text-[0.9375rem] font-bold " +
                "text-[var(--sk-strong)] hover:bg-[var(--sk-tint)] disabled:opacity-40"
              }
              disabled={!direct && !(who.id && onPerson)}
              title={direct ? "Open your DM" : "Start a DM"}
              onClick={() =>
                direct
                  ? onOpen(direct)
                  : who.id && onPerson?.({ id: who.id, name: name, image_48: who.image })
              }
            >
              <MessageSquare size={17} />
              Message
            </button>
            <button
              className={
                "inline-flex h-9 w-9 items-center justify-center rounded-[8px] border " +
                "border-[var(--sk-outline)] text-[var(--sk-strong)] hover:bg-[var(--sk-tint)]"
              }
              aria-label="More"
              onClick={(event) =>
                menuBelow(event.currentTarget, [
                  ...(who.id
                    ? [
                        {
                          label: "Copy member ID",
                          icon: Link2,
                          onSelect: () =>
                            navigator.clipboard
                              .writeText(who.id!)
                              .then(() => toast("Member ID copied", "ok")),
                        },
                      ]
                    : []),
                  {
                    label: "Copy display name",
                    icon: Link2,
                    onSelect: () =>
                      navigator.clipboard
                        .writeText(slackProfile?.display_name || name)
                        .then(() => toast("Name copied", "ok")),
                  },
                ])
              }
            >
              <MoreVertical size={17} />
            </button>
          </div>
        </div>
        {(slackProfile?.email || slackProfile?.phone) && (
          <div className={section}>
            <div className="mb-3 text-[0.9375rem] font-black text-[var(--sk-text)]">
              Contact information
            </div>
            {slackProfile?.email && (
              <div className="flex items-center gap-3">
                <span
                  className={
                    "flex h-9 w-9 items-center justify-center rounded-[8px] " +
                    "bg-[var(--sk-tint)]"
                  }
                >
                  <Mail size={17} />
                </span>
                <div className="min-w-0">
                  <div className="text-[0.8125rem] font-bold text-[var(--sk-label)]">
                    Email Address
                  </div>
                  <a className="sk-link text-[0.9375rem]" href={`mailto:${slackProfile.email}`}>
                    {slackProfile.email}
                  </a>
                </div>
              </div>
            )}
            {slackProfile?.phone && (
              <div className="mt-3 flex items-center gap-3">
                <span
                  className={
                    "flex h-9 w-9 items-center justify-center rounded-[8px] " +
                    "bg-[var(--sk-tint)]"
                  }
                >
                  <Phone size={17} />
                </span>
                <div className="min-w-0">
                  <div className="text-[0.8125rem] font-bold text-[var(--sk-label)]">Phone</div>
                  <a className="sk-link text-[0.9375rem]" href={`tel:${slackProfile.phone}`}>
                    {slackProfile.phone}
                  </a>
                </div>
              </div>
            )}
          </div>
        )}
        {dms.length > 0 && (
          <div className={section}>
            <div className="mb-2 text-[0.9375rem] font-black text-[var(--sk-text)]">Recent DMs</div>
            {dms.slice(0, 5).map((slackChannelItem) => (
              <button
                key={slackChannelItem.id}
                className={
                  "flex h-8 w-full items-center gap-2 rounded-[6px] px-1 text-left " +
                  "text-[0.9375rem] text-[var(--sk-text)] hover:bg-[var(--sk-hover)]"
                }
                onClick={() => onOpen(slackChannelItem)}
              >
                <ChannelIcon slackChannel={slackChannelItem} />
                <span className="truncate">{mpimName(slackChannelItem)}</span>
              </button>
            ))}
          </div>
        )}
      </div>
    </aside>
  );
}
