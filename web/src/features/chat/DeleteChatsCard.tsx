import { useState } from "react";
import { ArrowDown, Check, Trash2 } from "lucide-react";
import { cn } from "@/lib/util";
import type { PermissionBlock } from "@/types/trace";
import type { Answer } from "./PermissionCard";
import { optionListHeight } from "./QuestionCard";

import { DELETE_CHATS } from "./trace";

export { DELETE_CHATS };

interface Chat {
  id: string;
  title: string;
  children: number;
}

function parseChats(input: Record<string, any>): Chat[] {
  if (!Array.isArray(input?.chats)) return [];
  return input.chats
    .filter((chat: any) => chat && typeof chat.id === "string")
    .map((chat: any) => ({
      id: chat.id,
      title: typeof chat.title === "string" && chat.title ? chat.title : chat.id,
      children: typeof chat.children === "number" ? chat.children : 0,
    }));
}

const plural = (n: number) => `${n} chat${n === 1 ? "" : "s"}`;

function chosenIds(answers: Record<string, string> | undefined): string[] | null {
  try {
    const ids = JSON.parse(answers?.ids ?? "");
    return Array.isArray(ids) ? ids : null;
  } catch {
    return null;
  }
}

// Same shape as the question card, in red: one row per chat, all ticked.
// Untick to keep a chat; the card can only delete what it lists.
export default function DeleteChatsCard({
  permissionBlock,
  onAnswer,
  docked,
}: {
  permissionBlock: PermissionBlock;
  onAnswer: Answer;
  docked?: boolean;
}) {
  const chats = parseChats(permissionBlock.input);
  const [picked, setPicked] = useState<string[]>(() => chats.map((chat) => chat.id));
  const [sent, setSent] = useState<{ behavior: string; answers?: Record<string, string> } | null>(
    null,
  );
  const response = permissionBlock.response ?? sent;

  if (response) {
    const ids = chosenIds(permissionBlock.response?.answers ?? sent?.answers);
    const count = ids ? ids.length : chats.length;
    return (
      <div
        className="px-1.5 py-[3px] font-sans text-xs text-ink-2"
        data-testid="delete-chats-summary"
      >
        <div className="flex items-center gap-2">
          <Trash2 size={13} className="shrink-0 text-ink-3" />
          {response.behavior === "deny" ? (
            <span className="text-ink-3">Kept {plural(chats.length)}</span>
          ) : (
            <span>
              <span className="text-ink-3">Deleted </span>
              <strong className="font-semibold text-ink">{plural(count)}</strong>
              {count < chats.length && (
                <span className="text-ink-3">, kept {chats.length - count}</span>
              )}
            </span>
          )}
        </div>
      </div>
    );
  }

  if (!docked)
    return (
      <div
        className="flex items-center gap-2 rounded-xl border border-err/40 bg-err/[0.07] px-3 py-2 font-sans text-xs text-err"
        data-testid="delete-chats-pending"
      >
        <Trash2 size={14} className="shrink-0" />
        <span className="min-w-0 flex-1 truncate">
          Delete {plural(chats.length)}? Confirm below
        </span>
        <ArrowDown size={13} className="shrink-0" />
      </div>
    );

  const cancel = () => {
    setSent({ behavior: "deny" });
    onAnswer(permissionBlock.requestId, "deny", { message: "User kept the chats" });
  };
  const send = () => {
    const answers = { ids: JSON.stringify(picked) };
    setSent({ behavior: "allow", answers });
    onAnswer(permissionBlock.requestId, "allow", { answers });
  };
  const toggle = (id: string) =>
    setPicked((cur) => (cur.includes(id) ? cur.filter((x) => x !== id) : [...cur, id]));

  const many = chats.length > 5;
  const allOn = picked.length === chats.length;
  return (
    <div
      className="flex max-h-[60vh] flex-col gap-3 rounded-[22px] border border-err/60 bg-raised p-3 font-sans tracking-normal shadow-card"
      data-testid="delete-chats-card"
    >
      <div className="shrink-0 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <span className="inline-flex h-5 items-center rounded-full bg-err/20 px-2 text-2xs text-err">
            Delete chats
          </span>
          {chats.length > 1 && (
            <button
              type="button"
              className="text-2xs text-ink-3 hover:text-ink"
              onClick={() => setPicked(allOn ? [] : chats.map((chat) => chat.id))}
            >
              {allOn ? "Untick all" : "Tick all"}
            </button>
          )}
        </div>
        <div className="text-md leading-snug text-ink">
          Delete {chats.length === 1 ? "this chat" : `these ${chats.length} chats`}?
        </div>
      </div>
      <div className={cn(optionListHeight, many ? "space-y-1.5" : "space-y-2")} role="group">
        {chats.map((chat) => {
          const on = picked.includes(chat.id);
          return (
            <button
              key={chat.id}
              type="button"
              role="checkbox"
              aria-checked={on}
              className={cn(
                "flex w-full items-start gap-3 rounded-xl border px-3 text-left transition-colors",
                many ? "py-1.5" : "py-2.5",
                on ? "border-err bg-err/15" : "border-line-strong bg-black/20",
              )}
              onClick={() => toggle(chat.id)}
            >
              <span
                aria-hidden
                className={cn(
                  "mt-[3px] flex h-[13px] w-[13px] shrink-0 items-center justify-center rounded-[3px] border-[1.5px]",
                  on ? "border-err bg-err" : "border-ink-3",
                )}
              >
                {on && <Check size={9} strokeWidth={3.5} className="text-white" />}
              </span>
              <span className="min-w-0 flex-1">
                <span className={cn("block truncate text-sm", on ? "text-ink" : "text-ink-3")}>
                  {chat.title}
                </span>
                {chat.children > 0 && (
                  <span className="block text-xs text-ink-3">
                    Also deletes {plural(chat.children)} started from it
                  </span>
                )}
              </span>
            </button>
          );
        })}
      </div>
      <div className="flex shrink-0 justify-end gap-2">
        <button className="btn" onClick={cancel}>
          Keep all
        </button>
        <button className="btn btn-danger" disabled={picked.length === 0} onClick={send}>
          Delete {plural(picked.length)}
        </button>
      </div>
    </div>
  );
}
