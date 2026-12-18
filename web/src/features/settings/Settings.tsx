import { lazy, Suspense, useState } from "react";
import { useSearchParams } from "react-router-dom";
import {
  ChatsTab,
  JeffTab,
  SidebarTab,
  SkillsTab,
  TabBar,
  VoiceTab,
  type SettingsTab,
} from "./ConfigTabs";
import { Plus, Power, Server, Trash2 } from "lucide-react";
import { useStore } from "@/store/storeContext";
import { deleteProject, powerOffNode, powerOnNode } from "@/lib/actions/projectActions";
import { ProfileSection, AppSection } from "./ProfileSection";
import { AboutYouLink } from "./AboutYouSection";
import { ChatLogLink } from "./ChatLogSection";
import { ErrorLogLink } from "./ErrorLogSection";
import { ActivityLink } from "./ActivitySection";
import { DeletedLink } from "./DeletedSection";
import { ProjectForm } from "./ProjectForm";
import { DiskSpace } from "./DiskSpace";
import { PushSection } from "./PushSection";
import { OnlineDot } from "@/components/ui/indicators";
import { ProjectAvatar } from "@/components/ui/avatars";
import { agentLabel } from "@/lib/format/agent";

const UsageSection = lazy(() => import("./UsageSection"));
const ToolboxPanel = lazy(() =>
  import("@/features/toolbox/ToolboxPage").then((mod) => ({ default: mod.ToolboxPanel })),
);
export default function Settings() {
  const store = useStore();
  const { state } = store;
  const [editing, setEditing] = useState<string | "new" | null>(null);
  const [params, setParams] = useSearchParams();
  const tab = (params.get("tab") as SettingsTab) || "general";
  const onTab = (next: SettingsTab) =>
    setParams(next === "general" ? {} : { tab: next }, { replace: true });
  if (tab !== "general")
    return (
      <div className="h-full overflow-y-auto">
        <div className="mx-auto w-full max-w-[50rem] space-y-6 px-6 py-8 max-md:px-3 max-md:py-5">
          <h1 className="page-title text-2xl">Settings</h1>
          <TabBar tab={tab} onTab={onTab} />
          {tab === "voice" && <VoiceTab />}
          {tab === "jeff" && <JeffTab />}
          {tab === "skills" && <SkillsTab />}
          {tab === "chats" && <ChatsTab />}
          {tab === "toolbox" && (
            <Suspense fallback={<p className="text-sm text-ink-3">Loading tools…</p>}>
              <ToolboxPanel />
            </Suspense>
          )}
          {tab === "sidebar" && <SidebarTab />}
        </div>
      </div>
    );
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto w-full max-w-[50rem] space-y-6 px-6 py-8 max-md:px-3 max-md:py-5">
        <h1 className="page-title text-2xl">Settings</h1>
        <TabBar tab={tab} onTab={onTab} />
        <ProfileSection />
        <AboutYouLink />
        <section className="space-y-4">
          <div className="flex items-end gap-3">
            <div className="min-w-0 flex-1">
              <h2 className="section-heading">Projects</h2>
              <p className="text-xs text-ink-3">
                One project per job: node, default agent and working directory.
              </p>
            </div>
            <button className="btn btn-primary" onClick={() => setEditing("new")}>
              <Plus size={14} />
              New project
            </button>
          </div>
          {editing === "new" && <ProjectForm partial={{}} onDone={() => setEditing(null)} />}
          <div className="space-y-1.5">
            {state.projects.map((project) =>
              editing === project.id ? (
                <ProjectForm key={project.id} partial={project} onDone={() => setEditing(null)} />
              ) : (
                <div key={project.id} className="card flex items-center gap-3 px-3 py-2.5">
                  <ProjectAvatar pick={project} size="md" />
                  <button
                    className="min-w-0 flex-1 text-left"
                    onClick={() => store.openTab({ kind: "project", id: project.id })}
                    title="Open project page"
                  >
                    <div className="truncate text-sm font-medium text-ink">{project.name}</div>
                    <div className="truncate text-2xs text-ink-3">
                      {state.nodes.find((node) => node.id === project.node_id)?.hostname ??
                        project.node_id}{" "}
                      · {project.default_agent ? agentLabel(project.default_agent) : "No agent"}
                      {project.default_model ? ` · ${project.default_model}` : ""} ·{" "}
                      <span className="font-mono">{project.default_cwd}</span>
                    </div>
                  </button>
                  <button className="btn btn-sm" onClick={() => setEditing(project.id)}>
                    Edit
                  </button>
                  <button
                    className="icon-btn h-7 w-7 hover:text-err"
                    aria-label={`Delete ${project.name}`}
                    title="Delete project"
                    onClick={() => deleteProject(store, project)}
                  >
                    <Trash2 size={13} />
                  </button>
                </div>
              ),
            )}
          </div>
        </section>
        <section className="space-y-2">
          <div>
            <h2 className="section-heading flex items-center gap-2">
              <Server size={15} className="text-ink-3" />
              Nodes
            </h2>
            <p className="text-xs text-ink-3">The machines your agents run on.</p>
          </div>
          <div className="card divide-y divide-white/[0.05]">
            {state.nodes.map((node) => (
              <div
                key={node.id}
                className="flex flex-wrap items-center gap-x-2.5 gap-y-1 px-3 py-2.5 text-sm"
              >
                <OnlineDot online={node.online} />
                <span className="text-ink">{node.hostname}</span>
                <span className="text-xs text-ink-3">
                  {node.os}/{node.arch}
                  {node.version ? ` · build ${node.version}` : ""}
                </span>
                {node.online && <DiskSpace nodeId={node.id} />}
                {node.update_waiting && (
                  <span
                    className="text-2xs text-warn"
                    title={
                      "The node installs updates when no terminal is open " +
                      "and no chat is running"
                    }
                  >
                    Update waiting · a terminal or chat is busy
                  </span>
                )}
                <span className="ml-auto flex flex-wrap gap-1.5 text-xs text-ink-2">
                  {(node.agents ?? []).length ? (
                    (node.agents ?? []).map((agentInfo) => (
                      <span key={agentInfo.name} className="font-mono">
                        {agentLabel(agentInfo.name, node.agents)}
                      </span>
                    ))
                  ) : (
                    <span className="text-ink-4">No agents</span>
                  )}
                </span>
                {node.features?.includes("poweroff") && node.online && (
                  <button
                    className="btn btn-sm"
                    title="Shut this worker down (start it again from Proxmox)"
                    onClick={() => powerOffNode(store, node.id)}
                  >
                    <Power size={12} />
                    Turn off
                  </button>
                )}
                {node.wakeable && !node.online && (
                  <button
                    className="btn btn-sm"
                    title="Start this worker"
                    onClick={() => powerOnNode(store, node.id)}
                  >
                    <Power size={12} />
                    Turn on
                  </button>
                )}
              </div>
            ))}
            {!state.nodes.length && (
              <div className="px-3 py-3 text-xs text-ink-3">No nodes connected yet.</div>
            )}
          </div>
        </section>
        <AppSection />
        <PushSection />
        <Suspense fallback={<p className="text-sm text-ink-3">Loading usage…</p>}>
          <UsageSection />
        </Suspense>
        <DeletedLink />
        <ActivityLink />
        <ChatLogLink />
        <ErrorLogLink />
      </div>
    </div>
  );
}
