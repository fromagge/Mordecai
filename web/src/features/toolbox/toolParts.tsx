import { useCallback, useEffect, useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import { Check, Copy, Globe } from "lucide-react";
import { api } from "@/api/client";
import type { Project, ToolPlatform, ToolSummary } from "@/types";
import { toast, toastError } from "@/components/ui/Dialogs";
import { ProjectAvatar } from "@/components/ui/avatars";
import { ago } from "@/lib/format/time";
import { useStore } from "@/store/storeContext";

export const PLATFORM_LABEL: Record<ToolPlatform, string> = { linux: "Linux", macos: "macOS" };
export const platformsText = (platforms: ToolPlatform[]) =>
  platforms.map((platform) => PLATFORM_LABEL[platform]).join(" · ");

/** The Toolbox lives as a tab in Settings. */
export const TOOLBOX_PATH = "/settings?tab=toolbox";
export const toolPath = (name: string) => `/toolbox/${encodeURIComponent(name)}`;

/** Every tool, or only what one project's chats can use. Reloads after a change. */
export function useTools(project?: string) {
  const [tools, setTools] = useState<ToolSummary[]>();
  const reload = useCallback(() => api.tools(project).then(setTools, toastError), [project]);
  useEffect(() => {
    void reload();
  }, [reload]);
  return { tools, reload };
}

export function useProjectOf() {
  const { state } = useStore();
  return (id: string): Project | undefined => state.projects.find((project) => project.id === id);
}

/** "Shared" or the project's avatar and name. */
export function ScopeLabel({ tool }: { tool: Pick<ToolSummary, "scope" | "project_id"> }) {
  const project = useProjectOf()(tool.project_id);
  if (tool.scope === "shared")
    return (
      <span className="inline-flex items-center gap-1 text-ink-2">
        <Globe size={11} className="shrink-0" />
        Shared
      </span>
    );
  return (
    <span className="inline-flex min-w-0 items-center gap-1.5">
      <ProjectAvatar pick={project} size="xs" className="shrink-0" />
      <span className="truncate" style={{ color: project?.color }}>
        {project?.name ?? "Unknown project"}
      </span>
    </span>
  );
}

export function ToolRow({ tool, showScope = true }: { tool: ToolSummary; showScope?: boolean }) {
  return (
    <li data-testid="tool-row">
      <Link
        to={toolPath(tool.name)}
        className="block min-w-0 px-4 py-3 hover:bg-white/[0.03] max-md:px-3"
      >
        <div className="flex items-baseline gap-2">
          <span className="min-w-0 truncate font-mono text-sm text-ink">{tool.name}</span>
          <span className="ml-auto shrink-0 font-mono text-2xs text-ink-4">v{tool.version}</span>
        </div>
        <p className="mt-0.5 line-clamp-2 text-[0.8125rem] leading-5 text-ink-3">{tool.summary}</p>
        <div className="mt-1.5 flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 text-2xs text-ink-3">
          {showScope && <ScopeLabel tool={tool} />}
          <span>{platformsText(tool.platforms)}</span>
          <span>{tool.uses_30d === 1 ? "1 use" : `${tool.uses_30d} uses`} in 30 days</span>
          <span className="min-w-0 max-w-full truncate">
            Updated {ago(tool.updated_at)} by {tool.updated_by.title}
          </span>
        </div>
      </Link>
    </li>
  );
}

export function ToolList({ tools, showScope }: { tools: ToolSummary[]; showScope?: boolean }) {
  return (
    <ul className="card divide-y divide-line overflow-hidden">
      {tools.map((tool) => (
        <ToolRow key={tool.name} tool={tool} showScope={showScope} />
      ))}
    </ul>
  );
}

/** Code that never pushes the page wider: it scrolls inside its own box. */
export function CodeBlock({
  text,
  copy,
  label,
  wrap,
}: {
  text: string;
  copy?: boolean;
  label?: string;
  /** Wrap long lines (one-line commands) instead of scrolling sideways under the copy button. */
  wrap?: boolean;
}) {
  const [done, setDone] = useState(false);
  const copyText = () =>
    navigator.clipboard?.writeText(text).then(() => {
      setDone(true);
      toast("Copied", "ok");
      setTimeout(() => setDone(false), 1500);
    }, toastError);
  return (
    <div className="relative min-w-0 rounded-lg border border-line bg-black/25">
      {label && (
        <div className="border-b border-white/[0.05] px-3 py-1.5 font-mono text-2xs text-ink-3">
          {label}
        </div>
      )}
      <pre
        className={
          "max-h-80 min-w-0 overflow-auto p-3 font-mono text-xs leading-relaxed text-ink-2 " +
          (copy ? "pr-12 " : "") +
          (wrap ? "whitespace-pre-wrap break-all" : "")
        }
      >
        {text}
      </pre>
      {copy && (
        <button
          className="icon-btn absolute right-1.5 top-1.5 h-7 w-7"
          aria-label="Copy"
          title="Copy"
          onClick={copyText}
        >
          {done ? <Check size={13} className="text-ok" /> : <Copy size={13} />}
        </button>
      )}
    </div>
  );
}

export function formatSize(bytes: number) {
  return bytes < 1024 ? `${bytes} B` : `${(bytes / 1024).toFixed(1)} KB`;
}

/** Two compact radio rows: shared with every project, or only in one. */
export function ScopeChooser({
  scope,
  projectId,
  onChange,
}: {
  scope: "shared" | "project" | null;
  projectId: string;
  onChange: (scope: "shared" | "project", projectId: string) => void;
}) {
  const { state } = useStore();
  const row =
    "flex min-h-8 cursor-pointer items-center gap-2 text-[0.8125rem] text-ink-2 max-md:min-h-10";
  const radio = "h-3 w-3 shrink-0";
  return (
    <div role="radiogroup" aria-label="Scope" className="space-y-0.5">
      <label className={row}>
        <input
          type="radio"
          name="tool-scope"
          className={radio}
          checked={scope === "shared"}
          onChange={() => onChange("shared", "")}
        />
        Shared with all projects
      </label>
      <label className={row}>
        <input
          type="radio"
          name="tool-scope"
          className={radio}
          checked={scope === "project"}
          onChange={() => onChange("project", projectId || state.projects[0]?.id || "")}
        />
        <span className="shrink-0">Only in</span>
        <select
          aria-label="Project"
          className="input !h-7 !min-h-0 min-w-0 max-w-[14rem] flex-1 !py-0 text-xs"
          value={scope === "project" ? projectId : ""}
          onChange={(event) => onChange("project", event.target.value)}
        >
          {scope !== "project" && (
            <option value="" disabled>
              Choose a project
            </option>
          )}
          {state.projects.map((project) => (
            <option key={project.id} value={project.id}>
              {project.name}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}

/** Same page frame as Todos: scrolls on its own, centred, roomy on desktop, tight on phones. */
export function ToolPageFrame({ children, testId }: { children: ReactNode; testId: string }) {
  return (
    <div className="h-full min-w-0 overflow-x-hidden overflow-y-auto" data-testid={testId}>
      <div className="mx-auto w-full max-w-[48rem] space-y-4 px-6 pb-24 pt-7 max-md:px-3 max-md:pt-3">
        {children}
      </div>
    </div>
  );
}
