export interface ListColumn {
  key: string;
  name: string;
  type: string;
}
export interface ListRow {
  id: string;
  created?: number;
  updated?: number;
  values: Record<string, unknown>;
}
export interface SlackListPage {
  title: string;
  permalink?: string;
  columns: ListColumn[];
  rows: ListRow[];
  next_cursor?: string;
}
export interface SelectOpt {
  label: string;
  color?: string;
}
export interface LinkVal {
  url: string;
  label?: string;
}

const asArray = (data: unknown): unknown[] =>
  Array.isArray(data) ? data : data == null || data === "" ? [] : [data];

export function selectValue(data: unknown): SelectOpt[] {
  return asArray(data)
    .map((data) =>
      typeof data === "string"
        ? { label: data }
        : data && typeof data === "object"
          ? {
              label: String((data as any).label ?? (data as any).value ?? ""),
              color: (data as any).color || undefined,
            }
          : { label: String(data) },
    )
    .filter((value) => value.label);
}
/** People in a user cell, with their avatar when the node sent one. */
export const userEntries = (data: unknown): { name: string; image?: string }[] =>
  asArray(data)
    .map((data) =>
      data && typeof data === "object"
        ? {
            name: String((data as any).real_name ?? (data as any).name ?? ""),
            image: (data as any).image_48 || undefined,
          }
        : { name: String(data) },
    )
    .filter((value) => value.name);
export const userValue = (data: unknown): string[] =>
  asArray(data)
    .map((data) =>
      data && typeof data === "object"
        ? String((data as any).real_name ?? (data as any).name ?? "")
        : String(data),
    )
    .filter(Boolean);
export function linkValue(data: unknown): LinkVal | undefined {
  const value = Array.isArray(data) ? data[0] : data;
  if (typeof value === "string") return value ? { url: value } : undefined;
  if (value && typeof value === "object" && (value as any).url)
    return { url: String((value as any).url), label: (value as any).label || undefined };
  return undefined;
}
export const checkboxValue = (data: unknown): boolean | undefined =>
  data == null ? undefined : data === true || data === "true" || data === 1;

export function cellText(type: string, data: unknown): string {
  if (data == null) return "";
  switch (type) {
    case "select":
      return selectValue(data)
        .map((selectOpt) => selectOpt.label)
        .join(", ");
    case "user":
      return userValue(data).join(", ");
    case "link": {
      const linkValueItem = linkValue(data);
      return linkValueItem
        ? linkValueItem.label && linkValueItem.label !== linkValueItem.url
          ? `${linkValueItem.label} (${linkValueItem.url})`
          : linkValueItem.url
        : "";
    }
    case "checkbox":
      return checkboxValue(data) ? "yes" : "no";
    case "vote":
      return String(typeof data === "number" ? data : asArray(data).length);
    default:
      return typeof data === "object" ? JSON.stringify(data) : String(data);
  }
}

const SLACK_COLORS: Record<string, string> = {
  red: "#e5484d",
  orange: "#f76b15",
  yellow: "#e2b200",
  green: "#30a46c",
  teal: "#12a594",
  cyan: "#00a2c7",
  blue: "#1d9bd1",
  indigo: "#6e6ade",
  purple: "#a277ff",
  violet: "#a277ff",
  pink: "#e93d82",
  magenta: "#d6409f",
  brown: "#a18072",
  gray: "#8b8d98",
  grey: "#8b8d98",
  black: "#52525b",
};
/**
 * Slack's dark-mode Lists tag colors (text, background); cyan and blue measured in Slack's web
 * client.
 */
const SLACK_CHIPS: Record<string, [string, string]> = {
  cyan: ["#63c29a", "#063225"],
  blue: ["#58bdde", "#002f4b"],
  green: ["#7bc66e", "#0f3313"],
  purple: ["#c3a5f5", "#2d1a52"],
  violet: ["#c3a5f5", "#2d1a52"],
  orange: ["#f5a660", "#3f2108"],
  yellow: ["#e8c55a", "#3a2c00"],
  red: ["#f5797f", "#4a1218"],
  pink: ["#f282b8", "#47112c"],
  magenta: ["#e47fd0", "#421339"],
  teal: ["#4fc4bd", "#03332f"],
  indigo: ["#a4a7f5", "#1f2154"],
  brown: ["#c9a48f", "#33221a"],
  gray: ["#b9babd", "rgba(248,248,248,0.1)"],
  grey: ["#b9babd", "rgba(248,248,248,0.1)"],
  black: ["#b9babd", "rgba(248,248,248,0.1)"],
};
// Light mode: dark text on a pale tint of the same color.
const SLACK_CHIPS_LIGHT: Record<string, [string, string]> = {
  cyan: ["#00714d", "#dcf5ea"],
  blue: ["#0b4c8c", "#e1f1fb"],
  green: ["#2b6f1f", "#e3f5dc"],
  purple: ["#5b2bb5", "#efe8fd"],
  violet: ["#5b2bb5", "#efe8fd"],
  orange: ["#8a4a00", "#fdebd7"],
  yellow: ["#6e5400", "#fdf3d0"],
  red: ["#a3121d", "#fde4e5"],
  pink: ["#9b1257", "#fce4f0"],
  magenta: ["#8f1a7c", "#fae5f6"],
  teal: ["#00655f", "#dcf4f2"],
  indigo: ["#3c3fa3", "#e8e9fd"],
  brown: ["#6b4a37", "#f2e9e3"],
  gray: ["#454245", "#ebebeb"],
  grey: ["#454245", "#ebebeb"],
  black: ["#454245", "#ebebeb"],
};
/** A select option's chip colors the way Slack draws them in a list card (dark and light mode). */
export function optionChip(text?: string): {
  fg: string;
  bg: string;
  fgLight: string;
  bgLight: string;
} {
  if (text && /^#[0-9a-f]{3,8}$/i.test(text))
    return { fg: text, bg: `${text}26`, fgLight: text, bgLight: `${text}1f` };
  const replaceItem = (text ?? "gray")
    .toLowerCase()
    .replace(/^(light|dark)_?/, "")
    .replace(/[^a-z]/g, "");
  const [fg, bg] = SLACK_CHIPS[replaceItem] ?? SLACK_CHIPS.gray,
    [fgLight, bgLight] = SLACK_CHIPS_LIGHT[replaceItem] ?? SLACK_CHIPS_LIGHT.gray;
  return { fg, bg, fgLight, bgLight };
}

export function optionColor(text?: string): string {
  if (!text) return SLACK_COLORS.gray;
  if (/^#[0-9a-f]{3,8}$/i.test(text)) return text;
  const replaceItem = text
    .toLowerCase()
    .replace(/^(light|dark)_?/, "")
    .replace(/[^a-z]/g, "");
  return SLACK_COLORS[replaceItem] ?? SLACK_COLORS.gray;
}

export interface PrColumns {
  name?: ListColumn;
  status?: ListColumn;
  po?: ListColumn;
  qe?: ListColumn;
  pipelines?: ListColumn;
  author?: ListColumn;
  pr?: ListColumn;
  env?: ListColumn;
  dates: ListColumn[];
}

export function prColumns(columns: ListColumn[]): PrColumns {
  const of = (type: string) => columns.filter((column) => column.type === type);
  const find = (type: string, re: RegExp, not?: RegExp) =>
    of(type).find((listColumn) => re.test(listColumn.name) && !(not && not.test(listColumn.name)));
  const env = find("link", /\benv|environment|preview|deploy/i);
  return {
    name:
      columns.find(
        (column) =>
          /^(name|title|pr name|pr)$/i.test(column.name.trim()) &&
          (column.type === "text" || column.type === "message"),
      ) ?? of("text")[0],
    status: find("select", /dev\s*status/i) ?? find("select", /status/i) ?? of("select")[0],
    po: find("checkbox", /\bpo\b|product\s*owner/i),
    qe: find("checkbox", /\bq[ae]\b|quality/i),
    pipelines: find("checkbox", /pipeline|\bci\b|build|checks/i),
    author: find("user", /author|developer|\bdev\b|owner|created\s*by|assignee/i) ?? of("user")[0],
    pr:
      find("link", /github|pull|\bpr\b/i, /\benv|environment|preview/i) ??
      of("link").find((listColumn) => listColumn !== env),
    env,
    dates: of("date"),
  };
}

export interface PrItem {
  id: string;
  name: string;
  ticketKey?: string;
  status?: SelectOpt;
  po?: boolean;
  qe?: boolean;
  pipelines?: boolean;
  authors: string[];
  pr?: LinkVal;
  env?: LinkVal;
  dates: { name: string; value: string }[];
  created?: number;
  updated?: number;
  row: ListRow;
}

const TICKET_RE = /\b([A-Z][A-Z0-9]{1,9}-\d+)\b/;
export const ticketKeyIn = (text?: string): string | undefined => text?.match(TICKET_RE)?.[1];

export function toPrItem(row: ListRow, cols: PrColumns): PrItem {
  const callback = (listColumn?: ListColumn) =>
    listColumn ? row.values?.[listColumn.name] : undefined;
  const name = String(callback(cols.name) ?? "").trim();
  const pr = linkValue(callback(cols.pr));
  return {
    id: row.id,
    name: name || pr?.label || pr?.url || row.id,
    ticketKey: ticketKeyIn(name) ?? ticketKeyIn(pr?.label),
    status: selectValue(callback(cols.status))[0],
    po: checkboxValue(callback(cols.po)),
    qe: checkboxValue(callback(cols.qe)),
    pipelines: checkboxValue(callback(cols.pipelines)),
    authors: userValue(callback(cols.author)),
    pr,
    env: linkValue(callback(cols.env)),
    dates: cols.dates
      .map((date) => ({ name: date.name, value: String(callback(date) ?? "") }))
      .filter((data) => data.value),
    created: row.created || undefined,
    updated: row.updated || undefined,
    row,
  };
}

export function prLabel(linkVal?: LinkVal): string {
  if (!linkVal) return "";
  const matchItem = linkVal.url.match(/\/pull\/(\d+)/)?.[1];
  if (matchItem) return `#${matchItem}`;
  if (linkVal.label) return linkVal.label;
  try {
    return new URL(linkVal.url).host;
  } catch {
    return linkVal.url;
  }
}

export function statusOptions(items: PrItem[]): (SelectOpt & { count: number })[] {
  const lookup = new Map<string, SelectOpt & { count: number }>();
  for (const it of items) {
    if (!it.status) continue;
    const value = lookup.get(it.status.label);
    if (value) value.count++;
    else lookup.set(it.status.label, { ...it.status, count: 1 });
  }
  return [...lookup.values()];
}

const norm = (text: string) => text.trim().toLowerCase().replace(/\s+/g, " ");
export const isMine = (it: PrItem, me: string[]): boolean => {
  const mine = me.map(norm).filter(Boolean);
  return !!mine.length && it.authors.some((author) => mine.includes(norm(author)));
};

export interface PrFilter {
  status?: string;
  mine?: boolean;
  me?: string[];
  q?: string;
}
export function filterPrItems(
  items: PrItem[],
  prFilter: PrFilter,
  columns: ListColumn[] = [],
): PrItem[] {
  const normItem = norm(prFilter.q ?? "");
  return items.filter((it) => {
    if (prFilter.status && it.status?.label !== prFilter.status) return false;
    if (prFilter.mine && !isMine(it, prFilter.me ?? [])) return false;
    if (normItem) {
      const hay = [
        it.name,
        it.ticketKey ?? "",
        it.status?.label ?? "",
        ...it.authors,
        it.pr?.url ?? "",
        ...columns.map((column) => cellText(column.type, it.row.values?.[column.name])),
      ]
        .join("\n")
        .toLowerCase();
      if (!normItem.split(" ").every((text) => hay.includes(text))) return false;
    }
    return true;
  });
}

export function prContextText(it: PrItem, columns: ListColumn[], listTitle?: string): string {
  const lines = [
    `Pull request from the Slack List${listTitle ? ` "${listTitle}"` : ""}: ${it.name}`,
  ];
  if (it.ticketKey) lines.push(`Jira ticket: ${it.ticketKey}`);
  if (it.pr) lines.push(`GitHub PR: ${it.pr.url}`);
  for (const listColumn of columns) {
    const data = it.row.values?.[listColumn.name];
    if (listColumn.type === "link" && it.pr && linkValue(data)?.url === it.pr.url) continue;
    const cellTextItem = cellText(listColumn.type, data);
    if (cellTextItem) lines.push(`${listColumn.name}: ${cellTextItem}`);
  }
  return lines.join("\n");
}
