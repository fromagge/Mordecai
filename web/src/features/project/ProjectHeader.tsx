import { useEffect, useState } from "react";
import { VpnSwitch } from "@/features/shell/Vpn";
import {
  ChevronDown,
  Cpu,
  ExternalLink,
  MoreHorizontal,
  Pencil,
  Plus,
  SquareTerminal,
} from "lucide-react";
import type { AgentInfo, NodeInfo, Project } from "@/types";
import { isLive } from "@/lib/tree";
import { cn } from "@/lib/util";
import { menuBelow } from "@/components/ui/ContextMenu";
import { GitHubIcon, JiraIcon, SlackIcon } from "@/components/ui/BrandIcons";
import { useStore } from "@/store/storeContext";
import {
  pickProjectLogo,
  projectMenu,
  removeProjectLogo,
  renameProject,
  setProjectLogo,
} from "@/lib/actions/projectActions";
import { NodeOutdated, OnlineDot } from "@/components/ui/indicators";
import { ProjectAvatar } from "@/components/ui/avatars";

export const projectAgentKind = (project: Project, node?: NodeInfo): AgentInfo["kind"] =>
  (node?.agents ?? []).find((agentInfo) => agentInfo.name === project.default_agent)?.kind ??
  (/copilot/i.test(project.default_agent) ? "copilot" : "claude");
export function LinkIcon({ url, size = 13 }: { url: string; size?: number }) {
  if (/atlassian\.net|jira/i.test(url)) return <JiraIcon size={size} />;
  if (/slack\.com/i.test(url)) return <SlackIcon size={size} />;
  if (/github\.com/i.test(url)) return <GitHubIcon size={size} className="text-ink-2" />;
  return <ExternalLink size={size} className="text-ink-3" />;
}
export function ProjectHeader({ project: project, node }: { project: Project; node?: NodeInfo }) {
  const store = useStore();
  const [renaming, setRenaming] = useState(false);
  const [name, setName] = useState(project.name);
  const [drag, setDrag] = useState(false);
  useEffect(() => setName(project.name), [project.name]);
  const sessions = store.state.sessions.filter(
    (session) => session.project_id === project.id && !session.archived,
  );
  const live = sessions.filter(isLive).length;
  const claudeAgents = (node?.agents ?? []).filter((agentInfo) => agentInfo.kind === "claude");
  const commit = () => {
    setRenaming(false);
    const trimItem = name.trim();
    if (trimItem && trimItem !== project.name) renameProject(store, project, trimItem);
    else setName(project.name);
  };
  const logoMenu = (el: Element) =>
    project.logo
      ? menuBelow(el, [
          { label: "Change logo…", onSelect: () => pickProjectLogo(store, project) },
          { label: "Remove logo", danger: true, onSelect: () => removeProjectLogo(store, project) },
        ])
      : pickProjectLogo(store, project);
  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-3">
      <button
        className={cn(
          "group relative shrink-0 rounded-xl ring-1 ring-white/10 transition-shadow",
          drag && "ring-2 ring-accent",
        )}
        aria-label={project.logo ? "Change logo" : "Add logo"}
        title={project.logo ? "Change logo" : "Add a logo (or drop an image)"}
        onClick={(event) => logoMenu(event.currentTarget)}
        onDragOver={(event) => {
          event.preventDefault();
          setDrag(true);
        }}
        onDragLeave={() => setDrag(false)}
        onDrop={(event) => {
          event.preventDefault();
          setDrag(false);
          const filesItem = event.dataTransfer.files?.[0];
          if (filesItem) setProjectLogo(store, project, filesItem);
        }}
      >
        <ProjectAvatar pick={project} size="xl" />
        <span
          className={
            "hover-reveal absolute -bottom-1 -right-1 flex h-5 w-5 items-center " +
            "justify-center rounded-full border border-line-strong bg-overlay " +
            "text-ink-2 opacity-0 transition-opacity group-hover:opacity-100"
          }
        >
          <Pencil size={10} />
        </span>
      </button>
      <div className="min-w-0 flex-1 basis-60">
        {renaming ? (
          <input
            autoFocus
            aria-label="Project name"
            className={
              "w-full rounded-md border border-accent/50 bg-black/20 px-1.5 " +
              "font-hoves text-2xl font-light tracking-tight text-ink outline-none"
            }
            value={name}
            onChange={(event) => setName(event.target.value)}
            onBlur={commit}
            onKeyDown={(event) => {
              if (
                event.key === "Enter" &&
                !event.nativeEvent.isComposing &&
                event.nativeEvent.keyCode !== 229
              )
                event.currentTarget.blur();
              if (event.key === "Escape") {
                setName(project.name);
                setRenaming(false);
              }
            }}
          />
        ) : (
          <div className="group flex min-w-0 items-center gap-1.5">
            <h1
              className="truncate font-hoves text-2xl font-light tracking-tight text-ink"
              onDoubleClick={() => setRenaming(true)}
            >
              {project.name}
            </h1>
            <button
              className={
                "icon-btn hover-reveal opacity-0 group-hover:opacity-100 " +
                "focus-visible:opacity-100"
              }
              aria-label="Rename project"
              title="Rename"
              onClick={() => setRenaming(true)}
            >
              <Pencil size={12} />
            </button>
            <button
              className="icon-btn h-7 w-7 shrink-0"
              aria-label="Project actions"
              onClick={(event) => menuBelow(event.currentTarget, projectMenu(store, project))}
            >
              <MoreHorizontal size={14} />
            </button>
          </div>
        )}
        <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-ink-3">
          <span className={cn("flex items-center gap-1.5", node?.online && "text-ink-2")}>
            <OnlineDot online={node?.online} />
            {node ? `${node.hostname} · ${node.online ? "online" : "offline"}` : "No node"}
          </span>
          <span>
            {sessions.length} chat{sessions.length === 1 ? "" : "s"}
            {live ? ` · ${live} live` : ""}
          </span>
          <span className="min-w-0 truncate font-mono text-2xs" title={project.default_cwd}>
            {project.default_cwd}
          </span>
        </div>
      </div>
      <div className="flex items-center gap-1.5 max-md:w-full max-md:flex-wrap">
        <NodeOutdated node={node} label />
        <VpnSwitch node={node} />
        <button
          className="btn btn-primary max-md:flex-1"
          onClick={() => store.openNewChat({ projectId: project.id })}
        >
          <Plus size={14} />
          New chat
        </button>
        <div className="flex max-md:flex-1">
          <button
            className={cn("btn max-md:flex-1", claudeAgents.length && "rounded-r-none")}
            onClick={() => store.newTerminal(project.id)}
          >
            <SquareTerminal size={14} />
            New terminal
          </button>
          {claudeAgents.length > 0 && (
            <button
              className="btn rounded-l-none border-l-0 px-1.5 max-md:hidden"
              aria-label="Terminal options"
              title="Open an agent TUI"
              onClick={(event) =>
                menuBelow(event.currentTarget, [
                  {
                    label: "Plain shell",
                    icon: SquareTerminal,
                    onSelect: () => store.newTerminal(project.id),
                  },
                  ...claudeAgents.map((claudeAgent) => ({
                    label: `${claudeAgent.name} TUI`,
                    icon: Cpu,
                    onSelect: () => store.newTerminal(project.id, claudeAgent.name),
                  })),
                ])
              }
            >
              <ChevronDown size={13} />
            </button>
          )}
        </div>
      </div>
    </header>
  );
}
