import { lazy, Suspense } from "react";
import { Link2, Server, Trash2 } from "lucide-react";
import { cn } from "@/lib/util";
import type { ProjectSection } from "@/lib/layout";
import { SlackIcon } from "@/components/ui/BrandIcons";
import { useStore } from "@/store/storeContext";
import { deleteProject } from "@/lib/actions/projectActions";
import { ProjectHeader } from "./ProjectHeader";
import { NotesEditor, Workstreams, LinksEditor } from "./ProjectEditors";
import { ChatDefaults, SlackSettings, NodeDetails } from "./ProjectSettings";
import { ImportSettings } from "./ImportSettings";
import { NodePanel } from "./NodePanel";
import { Disclosure } from "@/components/ui/layout";

const MemoryPage = lazy(() => import("@/features/memory/MemoryPage"));
const ProjectAgents = lazy(() => import("./ProjectAgents"));
const ProjectTools = lazy(() => import("@/features/toolbox/ProjectTools"));
export default function ProjectPage({
  projectId,
  section: requestedSection = "workstreams",
}: {
  projectId: string;
  section?: ProjectSection;
}) {
  // Projects no longer have an Overview section; old tabs pointing at it land on Workstreams.
  const section = requestedSection === "overview" ? "workstreams" : requestedSection;
  const store = useStore();
  const projectItem = store.project(projectId);
  const node = store.state.nodes.find((node) => node.id === projectItem?.node_id);
  if (!projectItem) return <div className="p-6 text-ink-3">Project not found.</div>;
  const links = projectItem.links ?? [];
  const showSlack = !!node?.features?.includes("slack") || !!projectItem.slack_lists?.length;
  const chatCount = store.state.sessions.filter(
    (session) => session.project_id === projectItem.id,
  ).length;
  return (
    <div className="h-full min-w-0 overflow-x-hidden overflow-y-auto" data-testid="project-page">
      <div
        className={
          "mx-auto w-full max-w-[56rem] space-y-4 px-6 pb-12 pt-7 max-md:px-3 " + "max-md:pt-4"
        }
      >
        <ProjectHeader project={projectItem} node={node} />
        <nav
          aria-label="Project sections"
          className={
            "flex min-w-0 gap-5 overflow-x-auto border-b border-line " +
            "scrollbar-none max-md:justify-between max-md:gap-0"
          }
        >
          {(["workstreams", "memory", "agents", "tools", "node", "settings"] as const).map(
            (tab) => (
              <button
                key={tab}
                aria-current={section === tab ? "page" : undefined}
                className={cn(
                  "-mb-px min-h-11 shrink-0 border-b-2 px-1 text-sm capitalize " +
                    "transition-colors max-md:text-xs",
                  section === tab
                    ? "border-accent text-ink"
                    : "border-transparent text-ink-3 hover:text-ink",
                )}
                onClick={() => store.openTab({ kind: "project", id: projectItem.id, section: tab })}
              >
                {tab[0].toUpperCase() + tab.slice(1)}
              </button>
            ),
          )}
        </nav>
        {section === "memory" && (
          <Suspense fallback={<div className="p-4 text-ink-3">Loading memory…</div>}>
            <MemoryPage
              key={projectItem.id}
              projectId={projectItem.id}
              embedded
              notes={<NotesEditor projectId={projectItem.id} />}
            />
          </Suspense>
        )}
        {section === "agents" && (
          <Suspense fallback={<div className="p-4 text-ink-3">Loading agents…</div>}>
            <ProjectAgents project={projectItem} node={node} />
          </Suspense>
        )}
        {section === "tools" && (
          <Suspense fallback={<div className="p-4 text-ink-3">Loading tools…</div>}>
            <ProjectTools project={projectItem} />
          </Suspense>
        )}
        {section === "workstreams" && <Workstreams project={projectItem} />}
        {section === "node" && <NodePanel node={node} />}
        {section === "settings" && (
          <>
            <ChatDefaults project={projectItem} node={node} />
            <div className="card divide-y divide-white/[0.05] overflow-hidden">
              <Disclosure
                className={flat}
                title="Links"
                icon={Link2}
                persist="proj.links"
                summary={
                  links.length ? links.map((link) => link.label || link.url).join(" · ") : "none"
                }
              >
                <LinksEditor project={projectItem} />
              </Disclosure>
              <ImportSettings project={projectItem} className={flat} />
              {showSlack && (
                <Disclosure
                  className={flat}
                  title="Slack"
                  icon={SlackIcon}
                  persist="proj.slack"
                  summary={
                    projectItem.slack_lists?.length
                      ? `${projectItem.slack_lists.length} list${projectItem.slack_lists.length === 1 ? "" : "s"}`
                      : "No lists"
                  }
                >
                  <SlackSettings project={projectItem} />
                </Disclosure>
              )}
              <Disclosure
                className={flat}
                title="Node"
                icon={Server}
                persist="proj.node"
                summary={node ? `${node.hostname} · ${node.online ? "online" : "offline"}` : "none"}
              >
                <NodeDetails node={node} />
              </Disclosure>
            </div>
            <div className="flex justify-end pt-2">
              <button
                className="btn btn-ghost btn-sm text-err/80 hover:text-err"
                onClick={() => deleteProject(store, projectItem)}
                title={`Delete ${projectItem.name} and its ${chatCount} chats`}
              >
                <Trash2 size={12} />
                Delete project…
              </button>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
const flat = "rounded-none border-0 bg-transparent shadow-none";
