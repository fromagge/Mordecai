import { describe, expect, it } from "vitest";
import {
  cellText,
  filterPrItems,
  isMine,
  linkValue,
  optionColor,
  prColumns,
  prContextText,
  prLabel,
  selectValue,
  statusOptions,
  ticketKeyIn,
  toPrItem,
  type ListColumn,
  type ListRow,
} from "./slackList";

const columns: ListColumn[] = [
  { key: "name", name: "Name", type: "text" },
  { key: "C1", name: "Dev Status", type: "select" },
  { key: "C2", name: "PO Approved", type: "checkbox" },
  { key: "C3", name: "QE Approved", type: "checkbox" },
  { key: "C4", name: "Pipelines Passing", type: "checkbox" },
  { key: "C5", name: "Author", type: "user" },
  { key: "C6", name: "Github PR URL", type: "link" },
  { key: "C7", name: "PR Env URL", type: "link" },
  { key: "C8", name: "Merge by", type: "date" },
  { key: "C9", name: "Votes", type: "vote" },
];
const row = (id: string, values: Record<string, unknown>): ListRow => ({
  id,
  created: 1792600000,
  updated: 1792608962,
  values,
});
const rows = [
  row("Rec1", {
    Name: "PROJ-23498 Fix login redirect",
    "Dev Status": [{ label: "Ready for Reviews", color: "green" }],
    "PO Approved": true,
    "QE Approved": false,
    Author: ["Alex Morgan"],
    "Github PR URL": { url: "https://github.com/acme/web/pull/412", label: "" },
    "PR Env URL": { url: "https://pr-412.env.example.com", label: "env" },
    "Merge by": "2026-10-30",
    Votes: 2,
  }),
  row("Rec2", {
    Name: "Bump deps",
    "Dev Status": [{ label: "In Progress", color: "blue" }],
    Author: ["Dana Rivers"],
  }),
  row("Rec3", {
    Name: "PROJ-1 Docs",
    "Dev Status": [{ label: "Ready for Reviews", color: "green" }],
    Author: ["Dana Rivers", "alex morgan "],
  }),
];

describe("cell values", () => {
  it("normalizes select, link, vote and checkbox shapes", () => {
    expect(selectValue([{ label: "Done", color: "green" }])).toEqual([
      { label: "Done", color: "green" },
    ]);
    expect(selectValue("Done")).toEqual([{ label: "Done" }]);
    expect(linkValue("https://x")).toEqual({ url: "https://x" });
    expect(linkValue([{ url: "https://y", label: "Y" }])).toEqual({ url: "https://y", label: "Y" });
    expect(linkValue(null)).toBeUndefined();
    expect(cellText("vote", 3)).toBe("3");
    expect(cellText("checkbox", false)).toBe("no");
    expect(cellText("user", ["A", "B"])).toBe("A, B");
  });
  it("maps Slack option color names", () => {
    expect(optionColor("green")).toBe("#30a46c");
    expect(optionColor("#123456")).toBe("#123456");
    expect(optionColor(undefined)).toBe(optionColor("gray"));
  });
  it("finds ticket keys and PR numbers", () => {
    expect(ticketKeyIn("PROJ-23498 Fix login")).toBe("PROJ-23498");
    expect(ticketKeyIn("fix: things")).toBeUndefined();
    expect(prLabel({ url: "https://github.com/a/b/pull/77" })).toBe("#77");
  });
});

describe("PR List rows", () => {
  const cols = prColumns(columns);
  const items = rows.map((rowItem) => toPrItem(rowItem, cols));
  it("picks the well-known columns", () => {
    expect([
      cols.name?.name,
      cols.status?.name,
      cols.po?.name,
      cols.qe?.name,
      cols.pipelines?.name,
      cols.author?.name,
      cols.pr?.name,
      cols.env?.name,
    ]).toEqual([
      "Name",
      "Dev Status",
      "PO Approved",
      "QE Approved",
      "Pipelines Passing",
      "Author",
      "Github PR URL",
      "PR Env URL",
    ]);
  });
  it("normalizes a row", () => {
    const it0 = items[0];
    expect(it0.ticketKey).toBe("PROJ-23498");
    expect(it0.status).toEqual({ label: "Ready for Reviews", color: "green" });
    expect([it0.po, it0.qe, it0.pipelines]).toEqual([true, false, undefined]);
    expect(it0.pr?.url).toBe("https://github.com/acme/web/pull/412");
    expect(it0.env?.url).toBe("https://pr-412.env.example.com");
    expect(it0.dates).toEqual([{ name: "Merge by", value: "2026-10-30" }]);
    expect(items[1].ticketKey).toBeUndefined();
  });
  it("filters by status, mine and text", () => {
    expect(filterPrItems(items, { status: "Ready for Reviews" }).map((i) => i.id)).toEqual([
      "Rec1",
      "Rec3",
    ]);
    expect(
      filterPrItems(items, { mine: true, me: ["Alex Morgan", "gg"] }).map((i) => i.id),
    ).toEqual(["Rec1", "Rec3"]);
    expect(filterPrItems(items, { mine: true, me: [] })).toEqual([]);
    expect(filterPrItems(items, { q: "deps" }).map((i) => i.id)).toEqual(["Rec2"]);
    expect(filterPrItems(items, { q: "pr-412" }, columns).map((i) => i.id)).toEqual(["Rec1"]);
    expect(isMine(items[1], ["Alex Morgan"])).toBe(false);
  });
  it("counts statuses in order", () => {
    expect(
      statusOptions(items).map((statusOption) => [statusOption.label, statusOption.count]),
    ).toEqual([
      ["Ready for Reviews", 2],
      ["In Progress", 1],
    ]);
  });
  it("builds chat context with every field and the PR URL once", () => {
    const prContextTextItem = prContextText(items[0], columns, "PR List");
    expect(prContextTextItem).toContain("Jira ticket: PROJ-23498");
    expect(prContextTextItem.match(/github\.com\/acme\/web\/pull\/412/g)).toHaveLength(1);
    expect(prContextTextItem).toContain("PR Env URL: env (https://pr-412.env.example.com)");
    expect(prContextTextItem).toContain("PO Approved: yes");
  });
});
