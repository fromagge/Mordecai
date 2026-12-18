import { useEffect, useState } from "react";
import { useNavigate } from "react-router-dom";
import { RotateCcw, Trash2 } from "lucide-react";
import { api } from "@/api/client";
import type { DeletedChat } from "@/types";
import { toast, toastError } from "@/components/ui/Dialogs";
import { ago } from "@/lib/format/time";
import { SettingsLink, SettingsSubpage } from "./SettingsSubpage";

function by(chat: DeletedChat) {
  if (chat.deleted_by_kind === "system") return `by the hub (${chat.deleted_by})`;
  if (chat.deleted_by_kind === "agent") return `by an agent (${chat.deleted_by})`;
  if (!chat.deleted_by) return "";
  const parts = chat.deleted_by.split(" · ");
  return `from ${parts.length > 2 ? parts.slice(1, 3).join(" · ") : chat.deleted_by}`;
}

export function DeletedLink() {
  const [count, setCount] = useState<number>();
  useEffect(() => {
    api.deletedChats().then(
      (data) => setCount(data.chats.length),
      () => setCount(undefined),
    );
  }, []);
  return (
    <SettingsLink
      id="recently-deleted"
      heading="Recently deleted"
      to="/settings/deleted"
      icon={<Trash2 size={14} />}
      title="Restore a deleted chat"
      detail={
        count === undefined
          ? "Deleted chats stay here for 7 days"
          : count
            ? `${count} deleted in the last 7 days`
            : "Nothing deleted in the last 7 days"
      }
    />
  );
}

export default function DeletedPage() {
  return (
    <SettingsSubpage title="Recently deleted">
      <DeletedSection />
    </SettingsSubpage>
  );
}

function DeletedSection() {
  const navigate = useNavigate();
  const [chats, setChats] = useState<DeletedChat[]>();
  const [busy, setBusy] = useState("");

  useEffect(() => {
    api.deletedChats().then((data) => setChats(data.chats), toastError);
  }, []);

  const restore = (chat: DeletedChat) => {
    setBusy(chat.session_id);
    api
      .restoreChat(chat.session_id)
      .then((session) => {
        setChats((list) => list?.filter((item) => item.session_id !== chat.session_id));
        toast(`Restored “${chat.title}”`, "info", {
          label: "Open",
          run: () => navigate(`/s/${session.id}`),
        });
      }, toastError)
      .finally(() => setBusy(""));
  };

  return (
    <section className="space-y-3" aria-label="Recently deleted" data-usage-off>
      <p className="text-sm text-ink-3">Deleted chats stay here for 7 days.</p>
      {!chats ? (
        <p className="text-sm text-ink-3">Loading…</p>
      ) : !chats.length ? (
        <p className="card px-4 py-3 text-sm text-ink-3">
          No chats were deleted in the last 7 days.
        </p>
      ) : (
        <ul className="card divide-y divide-white/[0.04] overflow-hidden" data-testid="deleted">
          {chats.map((chat) => (
            <li key={chat.session_id} className="flex items-start gap-3 px-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="truncate text-sm text-ink">{chat.title || "Untitled chat"}</p>
                <p className="mt-0.5 text-2xs text-ink-3">
                  {[chat.project, `deleted ${ago(chat.deleted_at)}`, by(chat)]
                    .filter(Boolean)
                    .join(" · ")}
                </p>
                {chat.one_line && (
                  <p className="mt-1 line-clamp-2 break-words text-xs text-ink-2">
                    {chat.one_line}
                  </p>
                )}
              </div>
              <button
                className="btn btn-sm shrink-0"
                disabled={busy === chat.session_id}
                onClick={() => restore(chat)}
              >
                <RotateCcw size={12} />
                Restore
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
