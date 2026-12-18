import { useState } from "react";
import { ArrowDown, FoldVertical } from "lucide-react";
import type { PermissionBlock } from "@/types/trace";
import type { Answer } from "./PermissionCard";
import { optionListHeight } from "./QuestionCard";
import { COMPRESS } from "./trace";

export { COMPRESS };

interface Chat {
  id: string;
  title: string;
}

function parseChats(input: Record<string, any>): Chat[] {
  if (!Array.isArray(input?.chats)) return [];
  return input.chats
    .filter((chat: any) => chat && typeof chat.id === "string")
    .map((chat: any) => ({
      id: chat.id,
      title: typeof chat.title === "string" && chat.title ? chat.title : chat.id,
    }));
}

const subs = (n: number) => `${n} sub-chat${n === 1 ? "" : "s"}`;

// The agent asked to compress its chat: the user confirms on this amber card. The first chat is
// the one compressing; the rest are its descendants. All or nothing, nothing to untick.
export default function CompressCard({
  permissionBlock,
  onAnswer,
  docked,
}: {
  permissionBlock: PermissionBlock;
  onAnswer: Answer;
  docked?: boolean;
}) {
  const chats = parseChats(permissionBlock.input);
  const rest = Math.max(chats.length - 1, 0);
  const [sent, setSent] = useState<string | null>(null);
  const behavior = permissionBlock.response?.behavior ?? sent;

  if (behavior)
    return (
      <div
        className="flex items-center gap-2 px-1.5 py-[3px] font-sans text-xs text-ink-2"
        data-testid="compress-summary"
      >
        <FoldVertical size={13} className="shrink-0 text-ink-3" />
        {behavior === "deny" ? (
          <span className="text-ink-3">Kept the chats as they are</span>
        ) : (
          <span>
            <span className="text-ink-3">Compress queued for this chat and </span>
            <strong className="font-semibold text-ink">{subs(rest)}</strong>
          </span>
        )}
      </div>
    );

  if (!docked)
    return (
      <div
        className="flex items-center gap-2 rounded-xl border border-warn/40 bg-warn/[0.07] px-3 py-2 font-sans text-xs text-warn"
        data-testid="compress-pending"
      >
        <FoldVertical size={14} className="shrink-0" />
        <span className="min-w-0 flex-1 truncate">Compress this chat? Confirm below</span>
        <ArrowDown size={13} className="shrink-0" />
      </div>
    );

  const answer = (b: "allow" | "deny") => {
    setSent(b);
    onAnswer(
      permissionBlock.requestId,
      b,
      b === "deny" ? { message: "User kept the chats" } : undefined,
    );
  };
  return (
    <div
      className="flex max-h-[60vh] flex-col gap-3 rounded-[22px] border border-warn/60 bg-raised p-3 font-sans tracking-normal shadow-card"
      data-testid="compress-card"
    >
      <div className="shrink-0 space-y-2">
        <span className="inline-flex h-5 items-center rounded-full bg-warn/20 px-2 text-2xs text-warn">
          Compress
        </span>
        <div className="text-md leading-snug text-ink">
          Replace this chat{rest > 0 ? ` and its ${subs(rest)}` : ""} with one fresh chat?
        </div>
        <div className="text-xs text-ink-3">
          It waits for busy chats to finish, writes one brief, then moves these to Deleted
          (restorable for a week).
        </div>
      </div>
      <div className={optionListHeight}>
        {chats.map((chat, i) => (
          <div
            key={chat.id}
            className="truncate border-b border-line py-1.5 text-sm text-ink last:border-b-0"
          >
            {i > 0 && <span className="text-ink-3">↳ </span>}
            {chat.title}
          </div>
        ))}
      </div>
      <div className="flex shrink-0 justify-end gap-2">
        <button className="btn" onClick={() => answer("deny")}>
          Keep
        </button>
        <button className="btn btn-primary" onClick={() => answer("allow")}>
          Compress
        </button>
      </div>
    </div>
  );
}
