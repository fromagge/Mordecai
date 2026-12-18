// Pure helpers for the Settings tabs.

/** "a b 'c d'" -> ["a","b","c d"]: a command line without a shell. */
export function splitCommand(text: string): string[] {
  const out: string[] = [];
  let cur = "";
  let quote = "";
  let has = false;
  for (const ch of text) {
    if (quote) {
      if (ch === quote) quote = "";
      else cur += ch;
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      has = true;
    } else if (/\s/.test(ch)) {
      if (has || cur) out.push(cur);
      cur = "";
      has = false;
    } else cur += ch;
  }
  if (has || cur) out.push(cur);
  return out;
}

/** The hub sends null when no command is set. */
export function joinCommand(cmd: string[] | null | undefined): string {
  return (cmd ?? []).map((arg) => (/[\s"']/.test(arg) || arg === "" ? `"${arg}"` : arg)).join(" ");
}

export interface MergedSkill {
  name: string;
  sources: string[];
  detail: string;
  nodes: string[];
  jeff: boolean;
  installed: boolean;
}

/** One row per skill name across all nodes, plus disabled names no node has any more. */
export function mergeSkills(
  nodes: {
    hostname: string;
    id: string;
    skills?: { name: string; description: string; source: string }[];
  }[],
  routeSkills: string[],
  disabled: string[],
): MergedSkill[] {
  const byName = new Map<string, MergedSkill>();
  const entry = (name: string, installed: boolean) => {
    let item = byName.get(name);
    if (!item) {
      item = {
        name,
        sources: [],
        detail: "",
        nodes: [],
        jeff: routeSkills.includes(name),
        installed,
      };
      byName.set(name, item);
    }
    return item;
  };
  for (const node of nodes) {
    const label = node.hostname || node.id;
    for (const skill of node.skills ?? []) {
      const item = entry(skill.name, true);
      if (skill.source && !item.sources.includes(skill.source)) item.sources.push(skill.source);
      if (!item.detail) item.detail = skill.description;
      if (!item.nodes.includes(label)) item.nodes.push(label);
    }
  }
  for (const name of disabled) entry(name, false);
  return [...byName.values()].sort((first, second) => first.name.localeCompare(second.name));
}

export interface NodeSkillRow {
  name: string;
  description: string;
  jeff: boolean;
}

export interface SpreadSkills {
  /** Node ids holding these skills, joined; stable across renders. */
  key: string;
  /** True when every node that reports skills has them. */
  everywhere: boolean;
  nodes: { id: string; label: string; online: boolean; agents: string[] }[];
  /** Skills shown (after the filter) and before it. */
  count: number;
  total: number;
  /** Shown skills, A to Z. */
  skills: NodeSkillRow[];
}

type SkillLike = { name: string; description: string; source: string };

/** Each skill once, grouped by the set of nodes that have it: every node first, then smaller sets. */
export function skillsBySpread(
  nodes: {
    hostname: string;
    id: string;
    online?: boolean;
    agents?: { name: string }[];
    skills?: SkillLike[];
  }[],
  routeSkills: string[],
  query = "",
): SpreadSkills[] {
  const reporting = nodes.filter((node) => node.skills?.length);
  const holders = new Map<string, { ids: string[]; skill: SkillLike }>();
  for (const node of reporting)
    for (const skill of node.skills ?? []) {
      const entry = holders.get(skill.name);
      if (entry) entry.ids.push(node.id);
      else holders.set(skill.name, { ids: [node.id], skill });
    }
  const sets = new Map<string, SkillLike[]>();
  for (const { ids, skill } of holders.values()) {
    const key = ids.join("\n");
    sets.set(key, [...(sets.get(key) ?? []), skill]);
  }
  const needle = query.trim().toLowerCase();
  return [...sets.entries()]
    .map(([key, all]) => {
      const ids = key.split("\n");
      const skills = all
        .filter(
          (skill) =>
            !needle ||
            `${skill.name} ${skill.description} ${skill.source}`.toLowerCase().includes(needle),
        )
        .map((skill) => ({
          name: skill.name,
          description: skill.description,
          jeff: routeSkills.includes(skill.name),
        }))
        .sort((a, b) => a.name.localeCompare(b.name));
      return {
        key,
        everywhere: ids.length === reporting.length && reporting.length > 1,
        nodes: ids.map((id) => {
          const node = reporting.find((item) => item.id === id)!;
          return {
            id,
            label: node.hostname || node.id,
            online: !!node.online,
            agents: [...new Set((node.agents ?? []).map((agent) => agent.name))],
          };
        }),
        count: skills.length,
        total: all.length,
        skills,
      };
    })
    .sort(
      (a, b) =>
        b.nodes.length - a.nodes.length ||
        a.nodes
          .map((node) => node.label)
          .join()
          .localeCompare(b.nodes.map((node) => node.label).join()),
    );
}
