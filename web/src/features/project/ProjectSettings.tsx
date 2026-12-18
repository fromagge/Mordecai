import { useEffect, useState } from "react";
import { ChevronDown, Cpu, Pencil, Plus, X } from "lucide-react";
import { api } from "@/api/client";
import type { NodeInfo, Project } from "@/types";
import { menuBelow } from "@/components/ui/ContextMenu";
import { promptDialog, toast } from "@/components/ui/Dialogs";
import { CLAUDE_MODELS, COPILOT_MODELS } from "@/features/jira/TicketPicker";
import { GitHubIcon, JiraIcon, SlackIcon } from "@/components/ui/BrandIcons";
import { useStore } from "@/store/storeContext";
import { projectAgentKind } from "./ProjectHeader";
import { OnlineDot } from "@/components/ui/indicators";
import { agentLabel } from "@/lib/format/agent";

export function ChatDefaults({ project: project, node }: { project: Project; node?: NodeInfo }) {
  const store = useStore();
  const kind = projectAgentKind(project, node);
  const models = kind === "copilot" ? COPILOT_MODELS : CLAUDE_MODELS;
  const set = async (text: string) => {
    if (text === (project.default_model ?? "")) return;
    try {
      await api.updateProject(project.id, { default_model: text });
      await store.refresh();
      toast(text ? `New chats use ${text}` : "New chats use the agent default", "ok");
    } catch (error: any) {
      toast(`Could not set model: ${error?.message ?? error}`, "error");
    }
  };
  const pick = (el: Element) =>
    menuBelow(el, [
      { type: "header", label: `${kind === "copilot" ? "Copilot" : "Claude"} model for new chats` },
      { label: "Agent default", checked: !project.default_model, onSelect: () => set("") },
      ...models.map((model) => ({
        label: model,
        checked: project.default_model === model,
        onSelect: () => set(model),
      })),
      ...(project.default_model && !models.includes(project.default_model)
        ? [{ label: project.default_model, checked: true }]
        : []),
      { type: "separator" as const },
      {
        label: "Custom…",
        icon: Pencil,
        onSelect: async () => {
          const promptDialogItem = await promptDialog({
            title: "Default model",
            label: "Model id",
            initial: project.default_model ?? "",
            placeholder: models[0],
            mono: true,
            confirmLabel: "Set model",
          });
          if (promptDialogItem !== null) set(promptDialogItem.trim());
        },
      },
    ]);
  return (
    <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-ink-3">
      <span className="flex items-center gap-1.5">
        <Cpu size={12} />
        New chats run
      </span>
      <span className="font-medium text-ink-2">{agentLabel(project.default_agent) || "—"}</span>
      <span>with</span>
      <button
        className="btn btn-sm !min-h-0 !min-w-0"
        aria-label="Default model"
        onClick={(event) => pick(event.currentTarget)}
      >
        {project.default_model || "Agent default"}
        <ChevronDown size={11} className="text-ink-3" />
      </button>
      {project.default_permission_mode && (
        <span className="text-ink-4">
          · {project.default_permission_mode.replace(/^./, (letter) => letter.toUpperCase())}
        </span>
      )}
    </div>
  );
}
export function SlackSettings({ project: project }: { project: Project }) {
  const store = useStore();
  const [lists, setLists] = useState<{ id: string; label: string }[]>(project.slack_lists ?? []);
  const [busy, setBusy] = useState(false);
  const reset = () => setLists((project.slack_lists ?? []).map((data) => ({ ...data })));
  useEffect(reset, [project.id, JSON.stringify(project.slack_lists ?? [])]);
  const clean = lists
    .map((list) => ({ id: list.id.trim(), label: list.label.trim() || list.id.trim() }))
    .filter((data) => data.id);
  const dirty = JSON.stringify(clean) !== JSON.stringify(project.slack_lists ?? []);
  const save = async () => {
    setBusy(true);
    try {
      await api.updateProject(project.id, { slack_lists: clean });
      await store.refresh();
      toast("Slack settings saved", "ok");
    } catch (error: any) {
      toast(`Could not save: ${error?.message ?? error}`, "error");
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className="space-y-4">
      <div>
        <div className="label">Slack Lists</div>
        <div className="space-y-1.5">
          {lists.map((list, i) => (
            <div key={i} className="flex gap-1.5">
              <input
                className="input w-44 font-mono text-xs max-md:w-32"
                placeholder="F09G544GZUY"
                aria-label={`List ${i + 1} id`}
                value={list.id}
                onChange={(event) =>
                  setLists(
                    lists.map((list, index) =>
                      index === i ? { ...list, id: event.target.value } : list,
                    ),
                  )
                }
              />
              <input
                className="input flex-1"
                placeholder="Label (e.g. PR List)"
                aria-label={`List ${i + 1} label`}
                value={list.label}
                onChange={(event) =>
                  setLists(
                    lists.map((list, index) =>
                      index === i ? { ...list, label: event.target.value } : list,
                    ),
                  )
                }
              />
              <button
                className="icon-btn h-[2.125rem] w-[2.125rem]"
                aria-label="Remove list"
                onClick={() => setLists(lists.filter((_, index) => index !== i))}
              >
                <X size={13} />
              </button>
            </div>
          ))}
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => setLists([...lists, { id: "", label: "" }])}
          >
            <Plus size={12} />
            Add list
          </button>
        </div>
      </div>
      <div className="flex justify-end gap-2">
        {dirty && (
          <button className="btn btn-ghost btn-sm" onClick={reset}>
            Discard
          </button>
        )}
        <button className="btn btn-sm" disabled={!dirty || busy} onClick={save}>
          Save Slack settings
        </button>
      </div>
    </div>
  );
}
export function NodeDetails({ node }: { node?: NodeInfo }) {
  if (!node)
    return <div className="text-sm text-ink-3">No node assigned — pick one in Settings.</div>;
  const agents = node.agents ?? [];
  const features = node.features ?? [];
  return (
    <dl
      className={
        "grid grid-cols-[7rem_minmax(0,1fr)] gap-x-3 gap-y-2 text-sm " +
        "max-md:grid-cols-1 max-md:gap-y-0.5"
      }
    >
      <dt className="text-xs text-ink-3 max-md:mt-2">Host</dt>
      <dd className="flex items-center gap-2">
        <OnlineDot online={node.online} />
        {node.hostname}
        <span className="text-xs text-ink-3">
          {node.os}/{node.arch} · v{node.version}
        </span>
      </dd>
      <dt className="text-xs text-ink-3 max-md:mt-2">Agents</dt>
      <dd className="text-xs text-ink-2">
        {agents.length ? (
          `${agents.map((agent) => agent.name).join(", ")}: ` +
          "limits, usage and MCP servers are on the Agents tab"
        ) : (
          <span className="text-ink-3">None reported</span>
        )}
      </dd>
      {features.length > 0 && (
        <>
          <dt className="text-xs text-ink-3 max-md:mt-2">Integrations</dt>
          <dd className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
            {features.map((feature) => (
              <span key={feature} className="flex items-center gap-1">
                {feature === "jira" ? (
                  <JiraIcon size={12} />
                ) : feature === "slack" ? (
                  <SlackIcon size={12} />
                ) : feature === "github" ? (
                  <GitHubIcon size={12} />
                ) : null}
                {feature === "github"
                  ? "GitHub"
                  : feature.replace(/^./, (letter) => letter.toUpperCase())}
              </span>
            ))}
          </dd>
        </>
      )}
    </dl>
  );
}
