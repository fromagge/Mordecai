import { useMemo, useState } from "react";
import { Link, Navigate, useSearchParams } from "react-router-dom";
import { Plus, Search, Wrench } from "lucide-react";
import { Empty } from "@/components/ui/layout";
import { ProjectAvatar } from "@/components/ui/avatars";
import type { ToolSummary } from "@/types";
import { useStore } from "@/store/storeContext";
import { TOOLBOX_PATH, ToolList, useTools } from "./toolParts";

/** Old /toolbox URL: the Toolbox is now a Settings tab. */
export default function ToolboxRedirect() {
  return <Navigate to={TOOLBOX_PATH} replace />;
}

/** Settings > Toolbox: every tool, grouped by scope. The filter lives in ?scope= (shared or a project id). */
export function ToolboxPanel() {
  const { state } = useStore();
  const { tools } = useTools();
  const [params, setParams] = useSearchParams();
  const [query, setQuery] = useState("");
  const filter = params.get("scope") ?? "all";
  const setFilter = (value: string) => {
    const next = new URLSearchParams(params);
    if (value === "all") next.delete("scope");
    else next.set("scope", value);
    setParams(next, { replace: true });
  };

  const counts = useMemo(() => {
    const byProject = new Map<string, number>();
    let shared = 0;
    for (const tool of tools ?? []) {
      if (tool.scope === "shared") shared++;
      else byProject.set(tool.project_id, (byProject.get(tool.project_id) ?? 0) + 1);
    }
    return { shared, byProject };
  }, [tools]);

  const text = query.trim().toLowerCase();
  const matching = (tools ?? []).filter(
    (tool) => !text || `${tool.name} ${tool.summary}`.toLowerCase().includes(text),
  );
  const projectsWithTools = state.projects.filter((project) => counts.byProject.has(project.id));
  const groups: { key: string; title: string; hint: string; tools: ToolSummary[] }[] = [];
  const shared = matching.filter((tool) => tool.scope === "shared");
  if ((filter === "all" || filter === "shared") && shared.length)
    groups.push({ key: "shared", title: "Shared", hint: "All projects", tools: shared });
  for (const project of projectsWithTools) {
    const own = matching.filter((tool) => tool.project_id === project.id);
    if ((filter === "all" || filter === project.id) && own.length)
      groups.push({ key: project.id, title: project.name, hint: "Only here", tools: own });
  }

  return (
    <div className="space-y-4" data-testid="toolbox">
      <header className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm text-ink-3">
            <span className="text-ink-2">
              {tools ? (tools.length === 1 ? "1 tool" : `${tools.length} tools`) : "Loading…"}
            </span>
            <span className="max-md:hidden"> · scripts agents wrote and reuse across chats.</span>
          </p>
        </div>
        <Link to="/toolbox/new" className="btn max-md:!min-h-8 max-md:h-8">
          <Plus size={12} />
          New tool
        </Link>
      </header>
      <div className="flex gap-2">
        <label className="relative min-w-0 flex-1">
          <Search
            size={13}
            className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-ink-3"
          />
          <input
            className="input !h-8 !py-0 pl-8 text-xs"
            placeholder="Search tools"
            aria-label="Search tools"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
        </label>
        <select
          aria-label="Filter by scope"
          className="input !h-8 !min-h-0 w-auto max-w-[45%] !py-0 text-xs max-md:!min-h-8"
          value={filter}
          onChange={(event) => setFilter(event.target.value)}
        >
          <option value="all">All · {tools?.length ?? 0}</option>
          <option value="shared">Shared · {counts.shared}</option>
          {projectsWithTools.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name} · {counts.byProject.get(project.id)}
            </option>
          ))}
        </select>
      </div>
      {tools && groups.length === 0 ? (
        <Empty icon={Wrench} title={text ? "No tools match" : "No tools yet"}>
          {text
            ? "Try another word, or switch the filter."
            : "Agents add tools when they write a script worth reusing. You can also add one yourself."}
        </Empty>
      ) : (
        groups.map((group) => (
          <section key={group.key} className="space-y-2" aria-label={group.title}>
            <h2 className="flex items-center gap-2 px-1 text-2xs font-medium uppercase tracking-[0.08em] text-ink-3">
              {group.key !== "shared" && (
                <ProjectAvatar
                  pick={state.projects.find((project) => project.id === group.key)}
                  size="xs"
                />
              )}
              <span className="truncate">{group.title}</span>
              <span className="font-normal normal-case tracking-normal text-ink-4">
                {group.hint} · {group.tools.length}
              </span>
            </h2>
            <ToolList tools={group.tools} />
          </section>
        ))
      )}
    </div>
  );
}
