import { type ReactNode } from "react";
import { Link } from "react-router-dom";
import {
  CheckSquare,
  GitPullRequest,
  Kanban,
  Repeat,
  MessageSquarePlus,
  Settings2,
  SquareTerminal,
} from "lucide-react";
import { tabKey, type TabRef } from "@/lib/layout";
import { cn } from "@/lib/util";
import { GitHubIcon, JiraIcon, SlackIcon } from "@/components/ui/BrandIcons";
import { useStore } from "@/store/storeContext";
import { ProjectAvatar, WorkstreamAvatar } from "@/components/ui/avatars";
import { StatusDot } from "@/components/ui/status";

type TabInfo = {
  label?: string;
  title?: string;
  icon: ReactNode;
  perms: number;
  unread: boolean;
  color?: string;
  badge?: number;
};
export function useTabInfo() {
  const { state, permCount, unread, perms, workstream, slackCount } = useStore();
  return (tabRef: TabRef): TabInfo => {
    const tabKeyItem = tabKey(tabRef);
    const base = { perms: 0, unread: !!unread[tabKeyItem] };
    const proj = (id?: string) => state.projects.find((project) => project.id === id);
    switch (tabRef.kind) {
      case "session": {
        const session = state.sessions.find((session) => session.id === tabRef.id);
        return {
          ...base,
          label: session?.title,
          icon: session ? (
            <StatusDot status={session.status} background={session.background_tasks} />
          ) : null,
          perms: session ? permCount(session) : (perms[tabRef.id]?.length ?? 0),
          color: proj(session?.project_id)?.color,
        };
      }
      case "term": {
        const terminal = state.terminals.find((terminal) => terminal.id === tabRef.id);
        return {
          ...base,
          label: terminal?.title,
          icon: (
            <SquareTerminal
              size={12}
              className={terminal?.status === "open" ? "text-ok/80" : "text-ink-4"}
            />
          ),
          color: proj(terminal?.project_id)?.color,
        };
      }
      case "memory": {
        const projItem = proj(tabRef.id);
        return {
          ...base,
          label: projItem?.name,
          title: projItem?.name,
          icon: projItem ? <ProjectAvatar pick={projItem} size="xs" /> : null,
          color: projItem?.color,
        };
      }
      case "jira": {
        const projItem = proj(tabRef.id);
        return {
          ...base,
          label: projItem && "Jira",
          title: projItem && `Jira · ${projItem.name}`,
          icon: <JiraIcon size={12} />,
          color: projItem?.color,
        };
      }
      case "slack": {
        const projItem = proj(tabRef.id);
        return {
          ...base,
          label: projItem && "Slack",
          title: projItem && `Slack · ${projItem.name}`,
          icon: <SlackIcon size={12} />,
          color: projItem?.color,
          badge: slackCount(projItem?.node_id),
        };
      }
      case "todos": {
        const projItem = proj(tabRef.id);
        return {
          ...base,
          label: projItem && "Todos",
          title: projItem && `Todos · ${projItem.name}`,
          icon: <CheckSquare size={12} className="text-ink-2" />,
          color: projItem?.color,
        };
      }
      case "tickets": {
        const projItem = proj(tabRef.id);
        return {
          ...base,
          label: projItem && "Tickets",
          title: projItem && `Tickets · ${projItem.name}`,
          icon: <Kanban size={12} className="text-ink-2" />,
          color: projItem?.color,
        };
      }
      case "routines": {
        const projItem = proj(tabRef.id);
        return {
          ...base,
          label: projItem && "Routines",
          title: projItem && `Routines · ${projItem.name}`,
          icon: <Repeat size={12} className="text-ink-2" />,
          color: projItem?.color,
        };
      }
      case "github": {
        const projItem = proj(tabRef.id);
        return {
          ...base,
          label: projItem && "GitHub",
          title: projItem && `GitHub · ${projItem.name}`,
          icon: <GitHubIcon size={12} />,
          color: projItem?.color,
        };
      }
      case "prboard": {
        const projItem = proj(tabRef.id);
        return {
          ...base,
          label: projItem && "My PRs",
          title: projItem && `My PRs · ${projItem.name}`,
          icon: <GitPullRequest size={12} className="text-ink-2" />,
          color: projItem?.color,
        };
      }
      case "project": {
        const projItem = proj(tabRef.id);
        return {
          ...base,
          label: projItem?.name,
          icon: projItem ? (
            <ProjectAvatar pick={projItem} size="xs" />
          ) : (
            <Settings2 size={12} className="text-ink-2" />
          ),
          color: projItem?.color,
        };
      }
      case "workstream": {
        const workstreamItem = workstream(tabRef.id);
        return {
          ...base,
          label: workstreamItem?.name,
          icon: <WorkstreamAvatar pick={workstreamItem} />,
          color: workstreamItem?.color,
        };
      }
      case "pr": {
        const i = tabRef.id.indexOf(":");
        return {
          ...base,
          label: proj(tabRef.id.slice(0, i))
            ? `PR #${decodeURIComponent(tabRef.id.slice(i + 1))
                .split("/")
                .pop()}`
            : undefined,
          icon: <GitHubIcon size={12} />,
        };
      }
      case "ticket": {
        const i = tabRef.id.indexOf(":");
        const pid = tabRef.id.slice(0, i);
        return {
          ...base,
          label: proj(pid) ? tabRef.id.slice(i + 1) : undefined,
          icon: <JiraIcon size={12} />,
        };
      }
      case "new": {
        if (tabRef.id === "quick")
          return {
            ...base,
            label: "Quick chat",
            title: "Quick chat",
            icon: <MessageSquarePlus size={12} className="text-accent" />,
          };
        const projItem = proj(tabRef.id);
        return {
          ...base,
          label: projItem && "New chat",
          title: projItem && `New chat · ${projItem.name}`,
          icon: <MessageSquarePlus size={12} className="text-accent" />,
          color: projItem?.color,
        };
      }
    }
  };
}
export function ProjectChip({ compact }: { compact?: boolean }) {
  const store = useStore();
  const projectItem = store.currentProject ? store.project(store.currentProject) : undefined;
  if (!projectItem) return null;
  const node = store.state.nodes.find((node) => node.id === projectItem.node_id);
  const active = store.activeKey === `project:${projectItem.id}`;
  return (
    <Link
      to={`/p/${projectItem.id}`}
      onClick={() => store.openTab({ kind: "project", id: projectItem.id })}
      title={`${projectItem.name} — project page`}
      aria-label={`Current project ${projectItem.name}`}
      className={cn(
        "flex min-w-0 shrink-0 items-center gap-2 text-sm font-medium transition-colors",
        compact
          ? "max-w-[40vw] px-1"
          : "max-w-[13rem] border-r border-line px-3 hover:bg-white/[0.04]",
        active ? "text-white" : "text-ink hover:text-white",
      )}
    >
      <ProjectAvatar pick={projectItem} size="sm" />
      <span className="truncate">{projectItem.name}</span>
      {node && !node.online && (
        <span
          className="h-1.5 w-1.5 shrink-0 rounded-full bg-ink-4"
          title={`${node.hostname} offline`}
        />
      )}
    </Link>
  );
}
