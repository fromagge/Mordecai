import { Link } from "react-router-dom";
import { ArrowRight, Plus, Wrench } from "lucide-react";
import type { Project } from "@/types";
import { Disclosure } from "@/components/ui/layout";
import { TOOLBOX_PATH, ToolList, useTools } from "./toolParts";

/** Project -> Tools: what chats in this project can use. Its own tools first, then the shared ones. */
export default function ProjectTools({ project }: { project: Project }) {
  const { tools } = useTools(project.id);
  const own = (tools ?? []).filter((tool) => tool.scope === "project");
  const shared = (tools ?? []).filter((tool) => tool.scope === "shared");
  // Shared tools are the long list; keep them folded on phones.
  const phone = window.matchMedia("(max-width: 767px)").matches;
  return (
    <div className="space-y-4" data-testid="project-tools">
      <div className="flex items-center justify-between gap-3">
        <p className="min-w-0 text-sm text-ink-3">
          {tools ? `${tools.length} tools` : "Loading…"} your chats here can use.
        </p>
        <Link
          to={TOOLBOX_PATH}
          className="flex shrink-0 items-center gap-1 text-xs text-ink-3 hover:text-ink"
        >
          See all tools
          <ArrowRight size={12} />
        </Link>
      </div>
      <section className="space-y-2" aria-label={`Only in ${project.name}`}>
        <div className="flex items-center justify-between px-1">
          <h2 className="text-2xs font-medium uppercase tracking-[0.08em] text-ink-3">
            Only in {project.name}
            <span className="ml-2 font-normal normal-case tracking-normal text-ink-4">
              {own.length}
            </span>
          </h2>
          <Link
            to={`/toolbox/new?project=${encodeURIComponent(project.id)}`}
            className="flex items-center gap-1 text-xs text-ink-3 hover:text-ink"
          >
            <Plus size={12} />
            New tool
          </Link>
        </div>
        {tools && own.length === 0 ? (
          <div className="card flex items-center gap-3 px-4 py-4 text-xs text-ink-3">
            <Wrench size={14} className="shrink-0" />
            Nothing project-only yet. Agents add one when a script only makes sense here.
          </div>
        ) : (
          <ToolList tools={own} showScope={false} />
        )}
      </section>
      <Disclosure
        title="Shared tools"
        icon={Wrench}
        defaultOpen={!phone}
        summary={`${shared.length} · every project`}
        bodyClass="p-0"
      >
        <ToolList tools={shared} showScope={false} />
      </Disclosure>
    </div>
  );
}
