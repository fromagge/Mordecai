import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft } from "lucide-react";
import { api } from "@/api/client";
import type { ToolPlatform } from "@/types";
import { toast, toastError } from "@/components/ui/Dialogs";
import { useStore } from "@/store/storeContext";
import { PLATFORM_LABEL, ScopeChooser, TOOLBOX_PATH, ToolPageFrame, toolPath } from "./toolParts";

const NAME_RE = /^[a-z0-9]+(-[a-z0-9]+)*$/;
const PLATFORMS: ToolPlatform[] = ["linux", "macos"];
const label = "mb-1 block text-2xs font-medium uppercase tracking-[0.08em] text-ink-3";

export default function ToolNewPage() {
  const { state } = useStore();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const fromProject = state.projects.find((project) => project.id === params.get("project"));
  const [name, setName] = useState("");
  const [summary, setSummary] = useState("");
  const [scope, setScope] = useState<"shared" | "project">(fromProject ? "project" : "shared");
  const [projectId, setProjectId] = useState(fromProject?.id ?? "");
  const [platforms, setPlatforms] = useState<ToolPlatform[]>(["linux", "macos"]);
  const [toolMd, setToolMd] = useState("");
  const [busy, setBusy] = useState(false);

  const nameBad = name !== "" && !NAME_RE.test(name);
  const scopeProject = state.projects.find((project) => project.id === projectId);
  const valid =
    NAME_RE.test(name) &&
    summary.trim() !== "" &&
    platforms.length > 0 &&
    (scope === "shared" || projectId !== "");

  const backTo = fromProject ? `/p/${fromProject.id}/tools` : TOOLBOX_PATH;
  const togglePlatform = (platform: ToolPlatform) =>
    setPlatforms((now) =>
      now.includes(platform) ? now.filter((p) => p !== platform) : [...now, platform],
    );
  const create = () => {
    setBusy(true);
    api
      .createTool({
        name,
        summary: summary.trim(),
        scope,
        project_id: scope === "project" ? projectId : "",
        platforms,
        tool_md: toolMd,
      })
      .then(
        () => {
          toast(`Created ${name}`, "ok");
          navigate(toolPath(name), { replace: true });
        },
        (error) => {
          setBusy(false);
          toastError(error);
        },
      );
  };

  return (
    <ToolPageFrame testId="tool-new">
      <Link
        to={backTo}
        className="flex h-8 w-fit items-center gap-1.5 text-sm text-ink-3 hover:text-ink max-md:min-h-10"
      >
        <ArrowLeft size={14} />
        {fromProject ? `${fromProject.name} tools` : "Toolbox"}
      </Link>
      <h1 className="page-title text-2xl max-md:text-xl">New tool</h1>
      <div className="space-y-4">
        <div>
          <label className={label} htmlFor="tool-name">
            Name
          </label>
          <input
            id="tool-name"
            className="input font-mono"
            placeholder="my-tool"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            value={name}
            onChange={(event) => setName(event.target.value)}
            aria-invalid={nameBad}
          />
          {nameBad && (
            <p className="mt-1 text-2xs text-amber-400">
              Lowercase letters, digits and single dashes only, like check-disk-usage.
            </p>
          )}
        </div>
        <div>
          <label className={label} htmlFor="tool-summary">
            Summary
          </label>
          <input
            id="tool-summary"
            className="input"
            placeholder="One line on what it does"
            value={summary}
            onChange={(event) => setSummary(event.target.value)}
          />
        </div>
        <div>
          <span className={label}>Scope</span>
          <ScopeChooser
            scope={scope}
            projectId={projectId}
            onChange={(next, id) => {
              setScope(next);
              setProjectId(id);
            }}
          />
          <p className="mt-1 text-2xs leading-4 text-ink-3">
            {scope === "shared"
              ? "Shared: chats in every project can see and use it."
              : `Only in ${scopeProject?.name ?? "this project"}: only chats there see it, and it stays out of other projects.`}
          </p>
        </div>
        <fieldset>
          <legend className={label}>Platforms</legend>
          <div className="flex gap-4">
            {PLATFORMS.map((platform) => (
              <label
                key={platform}
                className="flex min-h-8 cursor-pointer items-center gap-2 text-[0.8125rem] text-ink-2 max-md:min-h-10"
              >
                <input
                  type="checkbox"
                  className="h-3 w-3"
                  checked={platforms.includes(platform)}
                  onChange={() => togglePlatform(platform)}
                />
                {PLATFORM_LABEL[platform]}
              </label>
            ))}
          </div>
          {platforms.length === 0 && (
            <p className="text-2xs text-amber-400">Pick at least one platform.</p>
          )}
        </fieldset>
        <div>
          <label className={label} htmlFor="tool-md">
            TOOL.md
          </label>
          <textarea
            id="tool-md"
            className="input min-h-[16rem] font-mono text-xs leading-relaxed"
            rows={12}
            spellCheck={false}
            placeholder={`# ${name || "my-tool"}\n\nWhat it does and when to use it.\n\n## Run\n\n\`\`\`\n${name || "my-tool"} --help\n\`\`\`\n`}
            value={toolMd}
            onChange={(event) => setToolMd(event.target.value)}
          />
        </div>
      </div>
      <div className="flex justify-end gap-2">
        <button className="btn" onClick={() => navigate(-1)}>
          Cancel
        </button>
        <button className="btn btn-primary" disabled={!valid || busy} onClick={create}>
          Create tool
        </button>
      </div>
    </ToolPageFrame>
  );
}
