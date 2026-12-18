import { HistoryRow, HistoryChange } from "./History";
import { orderActivity } from "./activityOrder";
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import {
  Avatar,
  boardTransition,
  IssueTypeIcon,
  issueType,
  PriorityIcon,
  statusCategory,
  StatusLozenge,
} from "./index";
import MarkdownImpl from "@/components/ui/MarkdownImpl";

describe("Jira visual language", () => {
  it("uses authoritative status categories and sensible legacy fallbacks", () => {
    expect(statusCategory("new", "In Progress")).toBe("new");
    expect(statusCategory("indeterminate", "Custom working status")).toBe("indeterminate");
    expect(statusCategory("done", "Shipped")).toBe("done");
    expect(statusCategory(undefined, "Code Review")).toBe("indeterminate");
    expect(statusCategory(undefined, "To Do")).toBe("new");
    expect(statusCategory("To Do")).toBe("new");
    expect(statusCategory("In Progress")).toBe("indeterminate");
    const done = renderToStaticMarkup(<StatusLozenge status="Shipped" category="done" caret />);
    expect(done).toContain("text-emerald-300");
    expect(done).toContain("uppercase");
    expect(
      renderToStaticMarkup(<StatusLozenge status="Doing" category="indeterminate" />),
    ).toContain("text-blue-200");
  });
  it("matches issue type names including team-specific variants", () => {
    for (const [name, kind] of [
      ["User Story", "story"],
      ["Production Bug", "bug"],
      ["Task", "task"],
      ["Epic", "epic"],
      ["Sub-task", "subtask"],
      ["Subtask", "subtask"],
      ["Spike", "other"],
    ])
      expect(issueType(name)).toBe(kind);
    expect(renderToStaticMarkup(<IssueTypeIcon type="Bug" />)).toContain("#e5493a");
    expect(renderToStaticMarkup(<PriorityIcon priority="Highest" />)).toContain("Highest");
  });
  it("derives stable initials without remote images", () => {
    const avatar = renderToStaticMarkup(<Avatar name="Dana Rivers" size={32} />);
    expect(avatar).toContain("DR");
    expect(avatar).not.toContain("<img");
    expect(avatar).toBe(renderToStaticMarkup(<Avatar name="Dana Rivers" size={32} />));
    expect(renderToStaticMarkup(<Avatar />)).toContain("Unassigned");
  });
  it("matches board destinations by target status rather than action name", () => {
    const transitions = [
      { id: "31", name: "Complete work", to: { name: "Done" } },
      { id: "21", name: "Done", to: { name: "In Progress" } },
    ];
    expect(boardTransition(transitions, "done")?.id).toBe("31");
    expect(boardTransition(transitions, "In Progress")?.id).toBe("21");
    expect(boardTransition(transitions, "Blocked")).toBeUndefined();
    expect(boardTransition([{ id: "1", name: "Done" }], "Done")).toBeUndefined();
  });
  it("renders rich Jira markdown with lists, code, tables, quotes and safe links", () => {
    const html = renderToStaticMarkup(
      <MarkdownImpl
        text={
          "## Acceptance criteria\n\n- **Validate** events\n- Preserve `request_id`\n\n" +
          "```js\nconst retry = 3;\n```\n\n" +
          "| Scenario | Result |\n| --- | --- |\n| Timeout | Retry |\n\n" +
          "> ⚠️ Deploy to staging first\n\n" +
          "[Design](https://example.com) [unsafe](javascript:alert(1))"
        }
      />,
    );
    for (const tag of ["<h2>", "<ul>", "<strong>", "<pre ", "<table", "<blockquote>"])
      expect(html).toContain(tag);
    expect(html).toContain('href="https://example.com"');
    expect(html).not.toContain('href="javascript:');
  });
});

describe("Jira history", () => {
  it("groups all changes under one author and timestamp", () => {
    const html = renderToStaticMarkup(
      <HistoryRow
        entry={{
          id: "1",
          author: "Dana Rivers",
          created: "2026-10-22T10:00:00Z",
          items: [
            {
              field: "status",
              field_type: "jira",
              from: "Queued",
              to: "Shipped",
              from_category: "new",
              to_category: "done",
            },
            {
              field: "priority",
              field_type: "jira",
              from: "Medium",
              to: "High",
            },
          ],
        }}
      />,
    );
    expect(html.match(/<article/g)).toHaveLength(1);
    expect(html.match(/<header/g)).toHaveLength(1);
    expect(html.match(/<time/g)).toHaveLength(1);
    expect(html).toContain("status, priority");
    expect(html).toContain("text-emerald-300");
    expect(html).toContain('aria-label="High"');
    expect(html).toContain('title="2026-10-22T10:00:00Z"');
  });
  it("renders avatars, label additions/removals, sprint chips and generic changes", () => {
    const render = (field: string, from: string, to: string) =>
      renderToStaticMarkup(<HistoryChange item={{ field, from, to, field_type: "jira" }} />);
    expect(render("assignee", "Dana Rivers", "Alex Morgan")).toContain("AM");
    const labels = render("labels", "backend triage", "backend ready");
    expect(labels).toContain("−triage");
    expect(labels).toContain("+ready");
    expect(labels).not.toContain(">backend<");
    expect(render("Sprint", "Sprint 23", "Sprint 24")).toContain("bg-blue-400/10");
    expect(render("Fix Version", "v1", "v2")).toContain("bg-blue-400/10");
    expect(render("Story Points", "3", "5")).toContain("<del");
    expect(render("resolution", "Fixed", "")).toContain("None");
    const desc = renderToStaticMarkup(
      <HistoryChange
        item={{
          field: "description",
          field_type: "jira",
          from: "(text changed)",
          to: "(text changed)",
          to_md: "New criteria",
        }}
      />,
    );
    expect(desc).toContain("<details");
    expect(desc).toContain("<summary");
  });
  it("interleaves activities by actual timestamps in both directions", () => {
    const rows = [
      { at: "2026-10-21T12:00:00Z", kind: "comment" },
      { at: "2026-10-22T09:00:00-0500", kind: "history" },
      { at: "2026-10-22T13:00:00Z", kind: "chat" },
    ];
    expect(orderActivity(rows, true).map((data) => data.kind)).toEqual([
      "history",
      "chat",
      "comment",
    ]);
    expect(orderActivity(rows, false).map((data) => data.kind)).toEqual([
      "comment",
      "chat",
      "history",
    ]);
    expect(rows[0].kind).toBe("comment");
  });
});
