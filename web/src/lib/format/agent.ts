import type { AgentInfo } from "@/types";

const KIND_LABEL: Record<string, string> = { claude: "Claude", codex: "Codex", copilot: "Copilot" };

function titleCase(text: string): string {
  return text
    .split(/[-_\s]+/)
    .filter(Boolean)
    .map((word) => word[0].toUpperCase() + word.slice(1))
    .join(" ");
}

/**
 * The name to show for an agent profile. Profiles are configured with ids like
 * "claude-team" or "codex"; people see "Claude" or "Codex". When a machine runs
 * several profiles of the same kind, the suffix tells them apart ("Claude (Team)").
 */
export function agentLabel(name: string, agents: AgentInfo[] = []): string {
  if (!name) return "";
  const kind = agents.find((agent) => agent.name === name)?.kind ?? kindFromName(name);
  const kindLabel = kind ? KIND_LABEL[kind] : undefined;
  if (!kindLabel) return titleCase(name);
  const sameKind = agents.filter((agent) => agent.kind === kind);
  const suffix = name.toLowerCase().replace(new RegExp(`^${kind}[-_]?`), "");
  if (!suffix || sameKind.length <= 1) return kindLabel;
  return `${kindLabel} (${titleCase(suffix)})`;
}

function kindFromName(name: string): string | undefined {
  const lower = name.toLowerCase();
  return Object.keys(KIND_LABEL).find((kind) => lower === kind || lower.startsWith(`${kind}-`));
}
