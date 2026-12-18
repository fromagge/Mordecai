import { useEffect, useMemo, useState } from "react";
import { Link, useParams } from "react-router-dom";
import { ChevronLeft, RouteOff } from "lucide-react";
import { api } from "@/api/client";
import { useStore } from "@/store/storeContext";
import { ago } from "@/lib/format/time";
import { OnlineDot } from "@/components/ui/indicators";
import { toast } from "@/components/ui/Dialogs";
import type { SkillUseChat } from "@/types";
import { Switch, useSettingsPayload } from "./ConfigTabs";

const heading = "px-1 text-2xs font-medium uppercase tracking-[0.08em] text-ink-3";
const row =
  "flex min-h-10 w-full min-w-0 items-center gap-3 px-3 py-2 text-left hover:bg-white/[0.03]";

/** One skill: where it's installed, whether it's on, and every chat that used it. */
export default function SkillDetailSection() {
  const { name = "" } = useParams();
  const { state } = useStore();
  const page = useSettingsPayload();
  const [chats, setChats] = useState<SkillUseChat[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    setChats(null);
    setFailed(false);
    api.skillUses(name).then(
      (rows) => live && setChats(rows),
      () => live && setFailed(true),
    );
    return () => {
      live = false;
    };
  }, [name]);

  const holders = useMemo(
    () =>
      state.nodes.flatMap((node) => {
        const skill = (node.skills ?? []).find((item) => item.name === name);
        return skill ? [{ node, skill }] : [];
      }),
    [state.nodes, name],
  );
  const description = holders.find((item) => item.skill.description)?.skill.description ?? "";
  const disabled = page.data?.settings.skills.disabled ?? [];
  const on = !disabled.includes(name);
  const jeff = page.data?.route_skills.includes(name) ?? true;
  const used = page.data?.skill_usage?.[name];

  const toggle = async (next: boolean) => {
    if (!page.data) return;
    const list = next ? disabled.filter((item) => item !== name) : [...disabled, name];
    setBusy(true);
    try {
      page.setData(await api.saveSettings("skills", { disabled: list }));
    } catch (error) {
      toast(error instanceof Error ? error.message : String(error), "error");
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[50rem] space-y-6 px-6 py-8 max-md:px-3 max-md:py-5">
        <div className="space-y-1.5">
          <Link
            to="/settings?tab=skills"
            className="inline-flex items-center gap-1 text-xs text-ink-3 hover:text-ink"
          >
            <ChevronLeft size={13} />
            Skills
          </Link>
          <div className="flex min-w-0 items-start gap-3">
            <h1 className="min-w-0 flex-1 break-words font-mono text-2xl text-ink max-md:text-xl">
              {name}
            </h1>
            {page.data && (
              <span className="mt-1.5 shrink-0">
                <Switch
                  on={on}
                  onChange={toggle}
                  label={`Use ${name} on every node`}
                  disabled={busy}
                />
              </span>
            )}
          </div>
          {description && <p className="text-sm leading-6 text-ink-2">{description}</p>}
          <div className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-2xs text-ink-3">
            <span>{on ? "On" : "Off on every node"}</span>
            {!jeff && on && (
              <span className="flex items-center gap-1">
                <RouteOff size={11} strokeWidth={1.75} aria-hidden />
                Jeff doesn't route to it
              </span>
            )}
            <span>{used ? `${used.count}× · last ${ago(used.last)}` : "Not used yet"}</span>
          </div>
        </div>

        <section className="space-y-2" aria-label="Installed on">
          <h2 className={heading}>Installed on · {holders.length}</h2>
          <ul className="card divide-y divide-line overflow-hidden">
            {holders.map(({ node }) => (
              <li key={node.id} className={row}>
                <OnlineDot online={!!node.online} />
                <span className="min-w-0 flex-1 truncate text-[0.8125rem] text-ink">
                  {node.hostname || node.id}
                </span>
                {!node.online && <span className="shrink-0 text-2xs text-ink-4">offline</span>}
              </li>
            ))}
            {holders.length === 0 && (
              <li className="px-3 py-2 text-sm text-ink-3">No node has it now.</li>
            )}
          </ul>
        </section>

        <section className="space-y-2" aria-label="Used in">
          <h2 className={heading}>Used in · {chats?.length ?? "…"}</h2>
          <ul className="card divide-y divide-line overflow-hidden">
            {failed && <li className="px-3 py-2 text-sm text-err">Couldn't load the log.</li>}
            {!failed && !chats && (
              <li className="px-3 py-2">
                <div className="skeleton h-4 w-2/3 rounded" />
              </li>
            )}
            {chats?.map((chat) => (
              <li key={chat.chat_id}>
                <Link
                  to={
                    chat.deleted
                      ? `/settings/chat-log/${encodeURIComponent(chat.chat_id)}`
                      : `/s/${chat.chat_id}`
                  }
                  className={row}
                >
                  <span className="min-w-0 flex-1">
                    <span
                      className={`block truncate text-[0.8125rem] ${
                        chat.deleted ? "text-ink-3" : "text-ink"
                      }`}
                    >
                      {chat.title || "Untitled chat"}
                    </span>
                    <span className="block truncate text-2xs text-ink-4">
                      {chat.deleted ? "Deleted · chat log · " : ""}
                      {chat.first_at === chat.last_at
                        ? ago(chat.last_at)
                        : `first ${ago(chat.first_at)}, last ${ago(chat.last_at)}`}
                    </span>
                  </span>
                  <span className="shrink-0 text-2xs tabular-nums text-ink-3">{chat.count}×</span>
                </Link>
              </li>
            ))}
            {chats?.length === 0 && (
              <li className="px-3 py-2 text-sm text-ink-3">No chat has used it yet.</li>
            )}
          </ul>
        </section>
      </div>
    </div>
  );
}
