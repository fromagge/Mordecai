import { ChevronDown } from "lucide-react";
import { api } from "@/api/client";
import type { Session } from "@/types";
import { confirmDialog, toast } from "@/components/ui/Dialogs";
import { menuBelow, type MenuItem } from "@/components/ui/ContextMenu";
import { useStore } from "@/store/storeContext";
import { agentLabel } from "@/lib/format/agent";
import { cn } from "@/lib/util";
import { AgentIcon, agentIconFor } from "./AgentIcon";

const chip =
  "inline-flex h-6 shrink-0 items-center gap-1.5 rounded-md px-1.5 text-xs leading-none " +
  "text-ink-2 max-[480px]:hidden";

type Store = ReturnType<typeof useStore>;
type Agents = NonNullable<Store["state"]["nodes"][number]["agents"]>;
async function switchAgent(store: Store, session: Session, agents: Agents, agent: string) {
  if (agent === session.agent) return;
  const name = agentLabel(agent, agents);
  const ok = await confirmDialog({
    title: `Switch this chat to ${name}?`,
    body:
      `${name} picks up from a summary of the conversation so far; ` +
      `your next message goes to it. You can switch back the same way.`,
    confirmLabel: `Switch to ${name}`,
  });
  if (!ok) return;
  try {
    store.patchSession(session.id, await api.updateSession(session.id, { agent }));
    toast(`This chat now runs on ${name}`, "ok");
  } catch (error: any) {
    toast(String(error?.message ?? error), "error");
  }
}

// "Switch agent" entry for the chat's ⋯ menu where the header chip is not shown.
export function agentMenuItem(store: Store, session: Session, busy: boolean): MenuItem | null {
  const agents = store.state.nodes.find((node) => node.id === session.node_id)?.agents ?? [];
  if (agents.length < 2) return null;
  return {
    label: `Agent: ${agentLabel(session.agent, agents)}`,
    icon: agentIconFor(agents.find((agent) => agent.name === session.agent)?.kind),
    disabled: busy,
    submenu: agents.map((agent) => ({
      label: agentLabel(agent.name, agents),
      icon: agentIconFor(agent.kind),
      checked: agent.name === session.agent,
      onSelect: () => switchAgent(store, session, agents, agent.name),
    })),
  };
}

// The agent running this chat; when its machine has several, pick another and the
// chat continues there with a condensed transcript (hub switchAgent).
export function AgentSwitch({ session, busy }: { session: Session; busy: boolean }) {
  const store = useStore();
  const agents = store.state.nodes.find((node) => node.id === session.node_id)?.agents ?? [];
  const current = agents.find((agent) => agent.name === session.agent);
  const label = agentLabel(session.agent, agents);
  const icon = <AgentIcon kind={current?.kind} size={13} className="shrink-0" />;
  if (agents.length < 2)
    return (
      <span className={chip}>
        {icon}
        {label}
      </span>
    );
  return (
    <button
      type="button"
      aria-label={`Chat agent: ${label}`}
      aria-haspopup="menu"
      disabled={busy}
      title={
        busy
          ? "Wait for the current turn to finish to switch agents"
          : "Switch the agent running this chat"
      }
      className={cn(
        chip,
        "border border-transparent hover:border-line-strong hover:text-ink",
        "disabled:cursor-default disabled:opacity-60 disabled:hover:border-transparent",
      )}
      onClick={(event) =>
        menuBelow(
          event.currentTarget,
          agents.map((agent) => ({
            label: agentLabel(agent.name, agents),
            icon: agentIconFor(agent.kind),
            checked: agent.name === session.agent,
            onSelect: () => switchAgent(store, session, agents, agent.name),
          })),
        )
      }
    >
      {icon}
      {label}
      <ChevronDown size={11} className="shrink-0 text-ink-4" />
    </button>
  );
}
