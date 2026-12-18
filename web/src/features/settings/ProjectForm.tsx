import { useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { api } from "@/api/client";
import type { Link, Project } from "@/types";
import { CLAUDE_MODELS, COPILOT_MODELS } from "@/features/jira/TicketPicker";
import { useStore } from "@/store/storeContext";
import { agentLabel } from "@/lib/format/agent";

export function ProjectForm({
  partial: partial,
  onDone,
}: {
  partial: Partial<Project>;
  onDone: () => void;
}) {
  const { state, refresh } = useStore();
  const [partialItem, setF] = useState<Partial<Project>>({
    color: "#a277ff",
    default_cwd: "~",
    ...partial,
    links: partial.links ?? [],
    node_id: partial.node_id ?? state.nodes[0]?.id,
  });
  const [err, setErr] = useState("");
  const node = state.nodes.find((node) => node.id === partialItem.node_id);
  const agents = node?.agents ?? [];
  const kind =
    agents.find((agent) => agent.name === partialItem.default_agent)?.kind ??
    (/copilot/i.test(partialItem.default_agent ?? "") ? "copilot" : "claude");
  const set = <K extends keyof Project>(value: K, nonNullable: Project[K]) =>
    setF((partial) => ({ ...partial, [value]: nonNullable }));
  const links = partialItem.links ?? [];
  const setLink = (i: number, partial: Partial<Link>) =>
    set(
      "links",
      links.map((link, index) => (index === i ? { ...link, ...partial } : link)),
    );
  const save = async () => {
    try {
      const body = { ...partialItem, links: links.filter((link) => link.url) };
      if (partial.id) await api.updateProject(partial.id, body);
      else await api.createProject(body);
      await refresh();
      onDone();
    } catch (error: any) {
      setErr(error.message);
    }
  };
  return (
    <div className="card space-y-3 p-5 animate-fade-in max-md:p-4">
      <div className="grid grid-cols-[1fr_5.625rem] gap-3">
        <div>
          <label className="label">Name</label>
          <input
            className="input"
            value={partialItem.name ?? ""}
            autoFocus={!partial.id}
            onChange={(event) => set("name", event.target.value)}
          />
        </div>
        <div>
          <label className="label">Color</label>
          <input
            type="color"
            className="input h-[2.125rem] p-1"
            value={partialItem.color}
            onChange={(event) => set("color", event.target.value)}
          />
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
        <div>
          <label className="label">Node</label>
          <select
            className="input"
            value={partialItem.node_id}
            onChange={(event) => set("node_id", event.target.value)}
          >
            {state.nodes.map((node) => (
              <option key={node.id} value={node.id}>
                {node.hostname} {node.online ? "" : "(offline)"}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label">Default agent</label>
          <select
            className="input"
            value={partialItem.default_agent ?? ""}
            onChange={(event) => set("default_agent", event.target.value)}
          >
            <option value="">—</option>
            {agents.map((agent) => (
              <option key={agent.name} value={agent.name}>
                {agentLabel(agent.name, agents)}
              </option>
            ))}
          </select>
        </div>
        <div>
          <label className="label">Fallback agent</label>
          <select
            className="input"
            aria-label="Fallback agent"
            title="Takes over a chat when the default agent hits its usage limit, until the reset"
            value={partialItem.fallback_agent ?? ""}
            onChange={(event) => set("fallback_agent", event.target.value)}
          >
            <option value="">None (wait for the reset)</option>
            {agents
              .filter((agent) => agent.name !== partialItem.default_agent)
              .map((agent) => (
                <option key={agent.name} value={agent.name}>
                  {agentLabel(agent.name, agents)}
                </option>
              ))}
          </select>
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3 max-md:grid-cols-1">
        <div>
          <label className="label">Default model (optional)</label>
          <input
            className="input"
            list={`models-${partial.id ?? "new"}`}
            placeholder="Agent default"
            value={partialItem.default_model ?? ""}
            onChange={(event) => set("default_model", event.target.value)}
          />
          <datalist id={`models-${partial.id ?? "new"}`}>
            {(kind === "copilot" ? COPILOT_MODELS : CLAUDE_MODELS).map((text) => (
              <option key={text} value={text} />
            ))}
          </datalist>
        </div>
        <div>
          <label className="label">Default permission mode</label>
          <select
            className="input"
            value={partialItem.default_permission_mode ?? ""}
            onChange={(event) => set("default_permission_mode", event.target.value)}
          >
            <option value="">Default</option>
            {["acceptEdits", "plan", "bypassPermissions"].map((text) => (
              <option key={text}>{text}</option>
            ))}
          </select>
        </div>
      </div>
      <label className="flex items-start gap-2 text-sm text-ink-2">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={!!partialItem.auto_approve}
          onChange={(event) => set("auto_approve", event.target.checked)}
        />
        <span>
          Always approve tool requests
          <span className="block text-2xs text-ink-3">
            Chats in this project never stop to ask — file writes, shell commands and
            Slack/GitHub/Jira posts all go through. Each approval still shows in the transcript.
          </span>
        </span>
      </label>
      <label className="flex items-start gap-2 text-sm text-ink-2">
        <input
          type="checkbox"
          className="mt-0.5"
          checked={!!partialItem.powers}
          onChange={(event) => set("powers", event.target.checked)}
        />
        <span>
          Powers
          <span className="block text-2xs text-ink-3">
            Web search, page fetch, market tools and the reviewed plugins for every chat in this
            project, on any machine.
          </span>
        </span>
      </label>
      <div>
        <label className="label">Jira board (optional)</label>
        <input
          className="input"
          inputMode="numeric"
          placeholder="Board id, e.g. 593"
          value={partialItem.jira_board || ""}
          onChange={(event) =>
            set("jira_board", Number(event.target.value.replace(/\D/g, "")) || 0)
          }
        />
      </div>
      <div>
        <label className="label">Default working directory</label>
        <input
          className="input font-mono"
          value={partialItem.default_cwd ?? ""}
          onChange={(event) => set("default_cwd", event.target.value)}
        />
      </div>
      <div>
        <label className="label">Links</label>
        <div className="space-y-2">
          {links.map((link, i) => (
            <div key={i} className="flex gap-2 max-md:flex-wrap">
              <input
                className="input w-40 max-md:w-full"
                placeholder="Label"
                value={link.label}
                onChange={(event) => setLink(i, { label: event.target.value })}
              />
              <input
                className="input min-w-0 flex-1"
                placeholder="https://…"
                value={link.url}
                onChange={(event) => setLink(i, { url: event.target.value })}
              />
              <button
                className="btn"
                aria-label="Remove link"
                onClick={() =>
                  set(
                    "links",
                    links.filter((_, index) => index !== i),
                  )
                }
              >
                <Trash2 size={13} />
              </button>
            </div>
          ))}
          <button
            className="btn btn-ghost btn-sm"
            onClick={() => set("links", [...links, { label: "", url: "" }])}
          >
            <Plus size={12} />
            Add link
          </button>
        </div>
      </div>
      {err && <div className="text-sm text-err">{err}</div>}
      <div className="flex justify-end gap-2">
        <button className="btn" onClick={onDone}>
          Cancel
        </button>
        <button className="btn btn-primary" disabled={!partialItem.name} onClick={save}>
          Save
        </button>
      </div>
    </div>
  );
}
