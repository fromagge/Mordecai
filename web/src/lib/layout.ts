export type TabKind =
  | "session"
  | "term"
  | "project"
  | "jira"
  | "workstream"
  | "ticket"
  | "memory"
  | "slack"
  | "github"
  | "prboard"
  | "todos"
  | "tickets"
  | "routines"
  | "pr"
  | "new";
export type ProjectSection =
  "overview" | "workstreams" | "memory" | "agents" | "tools" | "node" | "settings";
export type TabRef = { kind: TabKind; id: string; section?: ProjectSection };
const SECTIONS: ProjectSection[] = [
  "overview",
  "workstreams",
  "memory",
  "agents",
  "tools",
  "node",
  "settings",
];
export interface Group {
  tabs: TabRef[];
  active?: string;
}
export interface Layout {
  groups: Group[];
  focus: number;
  ratio: number;
}

export const MAX_GROUPS = 2;
const KINDS: TabKind[] = [
  "session",
  "term",
  "project",
  "jira",
  "workstream",
  "ticket",
  "memory",
  "slack",
  "github",
  "prboard",
  "todos",
  "tickets",
  "routines",
  "pr",
  "new",
];
const PREFIX: Record<TabKind, string> = {
  session: "s",
  term: "t",
  project: "p",
  jira: "j",
  workstream: "w",
  ticket: "k",
  memory: "m",
  slack: "l",
  github: "g",
  prboard: "b",
  todos: "o",
  tickets: "x",
  routines: "u",
  pr: "r",
  new: "n",
};

export const tabKey = (tabRef: TabRef) => `${tabRef.kind}:${tabRef.id}`;
export const tabPath = (tabRef: TabRef): string =>
  tabRef.kind === "memory"
    ? tabPath({ kind: "project", id: tabRef.id, section: "memory" })
    : `/${PREFIX[tabRef.kind]}/${encodeURIComponent(tabRef.id)}${
        tabRef.kind === "project" && tabRef.section && tabRef.section !== "overview"
          ? `/${tabRef.section}`
          : ""
      }`;
export function parseKey(key: string): TabRef | undefined {
  const i = key.indexOf(":");
  const kind = key.slice(0, i) as TabKind;
  return i > 0 && KINDS.includes(kind) ? { kind, id: key.slice(i + 1) } : undefined;
}
const TAB_ROUTE = new RegExp(`^/([${Object.values(PREFIX).join("")}])/(.+)$`);
export function tabFromPath(pathname: string): TabRef | undefined {
  const matchItem = pathname.match(TAB_ROUTE);
  if (!matchItem) return undefined;
  const kind = (Object.keys(PREFIX) as TabKind[]).find((key) => PREFIX[key] === matchItem[1])!;
  let id = matchItem[2];
  let section: ProjectSection | undefined;
  if (kind === "project") {
    const parts = id.split("/");
    // Old project-page tab, now the My PRs sidebar page.
    if (parts.length === 2 && parts[1] === "prs") {
      try {
        return { kind: "prboard", id: decodeURIComponent(parts[0]) };
      } catch {
        return { kind: "prboard", id: parts[0] };
      }
    }
    if (parts.length > 2 || (parts[1] && !SECTIONS.includes(parts[1] as ProjectSection)))
      return undefined;
    id = parts[0];
    section = parts[1] as ProjectSection | undefined;
  }
  try {
    id = decodeURIComponent(id);
  } catch {}
  return kind === "memory"
    ? { kind: "project", id, section: "memory" }
    : { kind, id, ...(section ? { section } : {}) };
}

export const emptyLayout = (): Layout => ({ groups: [{ tabs: [] }], focus: 0, ratio: 0.5 });
const clampRatio = (count: number) =>
  Number.isFinite(count) ? Math.min(0.8, Math.max(0.2, count)) : 0.5;

export function normalize(layout: Layout): Layout {
  let groups: Group[] = layout.groups.slice(0, MAX_GROUPS).map((group) => ({
    ...group,
    active: group.tabs.some((tab) => tabKey(tab) === group.active)
      ? group.active
      : group.tabs[0]
        ? tabKey(group.tabs[0])
        : undefined,
  }));
  let focus = layout.focus;
  if (groups.length > 1) {
    const kept = groups
      .map((group, i) => ({ g: group, i }))
      .filter(({ g: group }) => group.tabs.length);
    if (kept.length === 0) {
      groups = [{ tabs: [] }];
      focus = 0;
    } else if (kept.length < groups.length) {
      focus = Math.max(
        0,
        kept.findIndex(({ i }) => i === focus),
      );
      groups = kept.map(({ g: group }) => group);
    }
  }
  if (!groups.length) groups = [{ tabs: [] }];
  focus = Math.min(Math.max(0, focus | 0), groups.length - 1);
  return { groups, focus, ratio: clampRatio(layout.ratio) };
}

export function openIn(layout: Layout, tabRef: TabRef, count = layout.focus): Layout {
  const key = tabKey(tabRef);
  const groups = layout.groups.map((group) => ({ ...group, tabs: group.tabs.slice() }));
  const gi = Math.min(count, groups.length, MAX_GROUPS - 1);
  if (gi === groups.length) groups.push({ tabs: [] });
  const grp = groups[gi];
  if (!grp.tabs.some((tab) => tabKey(tab) === key)) {
    const at = grp.active ? grp.tabs.findIndex((tab) => tabKey(tab) === grp.active) : -1;
    grp.tabs.splice(at >= 0 ? at + 1 : grp.tabs.length, 0, tabRef);
  }
  grp.tabs = grp.tabs.map((tab) => (tabKey(tab) === key ? tabRef : tab));
  grp.active = key;
  return normalize({ ...layout, groups, focus: gi });
}

export function replaceTab(layout: Layout, fromKey: string, to: TabRef): Layout {
  const toKey = tabKey(to);
  return normalize({
    ...layout,
    groups: layout.groups.map((group) => {
      if (!group.tabs.some((tab) => tabKey(tab) === fromKey)) return group;
      const tabs: TabRef[] = [];
      for (const tabRef of group.tabs) {
        const tabKeyItem = tabKey(tabRef);
        if (tabKeyItem === toKey) continue;
        tabs.push(tabKeyItem === fromKey ? to : tabRef);
      }
      return { tabs, active: group.active === fromKey ? toKey : group.active };
    }),
  });
}

export function findTab(layout: Layout, key: string): number {
  if (layout.groups[layout.focus]?.tabs.some((tab) => tabKey(tab) === key)) return layout.focus;
  return layout.groups.findIndex((group) => group.tabs.some((tab) => tabKey(tab) === key));
}

export function closeIn(layout: Layout, key: string, count: number): Layout {
  const groups = layout.groups.map((group, i) => {
    if (i !== count) return group;
    const idx = group.tabs.findIndex((tab) => tabKey(tab) === key);
    if (idx < 0) return group;
    const tabs = group.tabs.filter((_, index) => index !== idx);
    const active =
      group.active === key
        ? tabs[Math.min(idx, tabs.length - 1)]
          ? tabKey(tabs[Math.min(idx, tabs.length - 1)])
          : undefined
        : group.active;
    return { tabs, active };
  });
  return normalize({ ...layout, groups });
}

export function removeEverywhere(layout: Layout, keys: string[] | Set<string>): Layout {
  const set = keys instanceof Set ? keys : new Set(keys);
  return normalize({
    ...layout,
    groups: layout.groups.map((group) => {
      if (!group.tabs.some((tab) => set.has(tabKey(tab)))) return group;
      const idx = group.tabs.findIndex((tab) => tabKey(tab) === group.active);
      const tabs = group.tabs.filter((tab) => !set.has(tabKey(tab)));
      let active = group.active && !set.has(group.active) ? group.active : undefined;
      if (!active && tabs.length)
        active = tabKey(tabs[Math.min(Math.max(0, idx), tabs.length - 1)]);
      return { tabs, active };
    }),
  });
}

export function moveTab(
  layout: Layout,
  key: string,
  from: number,
  to: number,
  index?: number,
): Layout {
  const src = layout.groups[from];
  const tab = src?.tabs.find((tab) => tabKey(tab) === key);
  if (!tab) return layout;
  if (to >= MAX_GROUPS) to = MAX_GROUPS - 1;
  if (from === to) {
    const tabs = src.tabs.filter((tab) => tabKey(tab) !== key);
    const at =
      index == null
        ? tabs.length
        : Math.min(
            Math.max(
              0,
              index > src.tabs.findIndex((tab) => tabKey(tab) === key) ? index - 1 : index,
            ),
            tabs.length,
          );
    tabs.splice(at, 0, tab);
    return normalize({
      ...layout,
      groups: layout.groups.map((group, i) => (i === from ? { ...group, tabs } : group)),
      focus: from,
    });
  }
  if (to >= layout.groups.length && layout.groups.length === 1 && src.tabs.length === 1)
    return layout;
  const groups = layout.groups.map((group) => ({ ...group, tabs: group.tabs.slice() }));
  if (to >= groups.length) groups.push({ tabs: [] });
  const groupsItem = groups[from];
  const si = groupsItem.tabs.findIndex((tab) => tabKey(tab) === key);
  groupsItem.tabs.splice(si, 1);
  if (groupsItem.active === key)
    groupsItem.active = groupsItem.tabs[Math.min(si, groupsItem.tabs.length - 1)]
      ? tabKey(groupsItem.tabs[Math.min(si, groupsItem.tabs.length - 1)])
      : undefined;
  const currentGroups = groups[to];
  const existing = currentGroups.tabs.findIndex((tab) => tabKey(tab) === key);
  if (existing >= 0) currentGroups.tabs.splice(existing, 1);
  currentGroups.tabs.splice(
    index == null ? currentGroups.tabs.length : Math.min(index, currentGroups.tabs.length),
    0,
    tab,
  );
  currentGroups.active = key;
  return normalize({ ...layout, groups, focus: to });
}

export function splitActive(layout: Layout): Layout {
  const groupsItem = layout.groups[layout.focus];
  const tabRef = groupsItem?.tabs.find((tab) => tabKey(tab) === groupsItem.active);
  if (!tabRef) return layout;
  const other = layout.focus === 0 ? 1 : 0;
  return openIn(layout, tabRef, other);
}

export function closeOthers(layout: Layout, key: string, count: number): Layout {
  return normalize({
    ...layout,
    groups: layout.groups.map((group, i) =>
      i === count ? { tabs: group.tabs.filter((tab) => tabKey(tab) === key), active: key } : group,
    ),
  });
}
export function closeToRight(layout: Layout, key: string, count: number): Layout {
  return normalize({
    ...layout,
    groups: layout.groups.map((group, i) => {
      if (i !== count) return group;
      const idx = group.tabs.findIndex((tab) => tabKey(tab) === key);
      const tabs = idx < 0 ? group.tabs : group.tabs.slice(0, idx + 1);
      return {
        tabs,
        active: tabs.some((tab) => tabKey(tab) === group.active) ? group.active : key,
      };
    }),
  });
}
export function closeGroup(layout: Layout, count: number): Layout {
  return normalize({
    ...layout,
    groups: layout.groups.map((group, i) => (i === count ? { tabs: [] } : group)),
  });
}

export function parseLayout(raw: unknown, legacyTabs?: unknown): Layout {
  const okTab = (value: any): value is TabRef =>
    value && typeof value.id === "string" && KINDS.includes(value.kind);
  const migrateGroup = (value: any): Group => {
    const tabs: TabRef[] = [];
    for (const tabRef of (Array.isArray(value?.tabs) ? value.tabs : []).filter(okTab) as TabRef[]) {
      const next: TabRef =
        tabRef.kind === "memory"
          ? { kind: "project", id: tabRef.id, section: "memory" }
          : tabRef.kind === "project" && (tabRef.section as string) === "prs"
            ? { kind: "prboard", id: tabRef.id }
            : {
                kind: tabRef.kind,
                id: tabRef.id,
                ...(tabRef.kind === "project" && tabRef.section && SECTIONS.includes(tabRef.section)
                  ? { section: tabRef.section }
                  : {}),
              };
      const i = tabs.findIndex((tab) => tabKey(tab) === tabKey(next));
      if (i < 0) tabs.push(next);
      else if (tabKey(tabRef) === value?.active) tabs[i] = next;
    }
    const active =
      typeof value?.active === "string" ? value.active.replace(/^memory:/, "project:") : undefined;
    return { tabs, active };
  };
  const rawItem = raw as any;
  if (rawItem && Array.isArray(rawItem.groups)) {
    const groups: Group[] = rawItem.groups
      .slice(0, MAX_GROUPS)
      .map((group: any) => migrateGroup(group));
    return normalize({ groups, focus: Number(rawItem.focus) || 0, ratio: Number(rawItem.ratio) });
  }
  if (Array.isArray(legacyTabs))
    return normalize({ groups: [migrateGroup({ tabs: legacyTabs })], focus: 0, ratio: 0.5 });
  return emptyLayout();
}

export const allTabs = (layout: Layout) => layout.groups.flatMap((group) => group.tabs);
