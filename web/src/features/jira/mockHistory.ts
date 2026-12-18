import type { HistoryEntry } from "./History";
export function mockHistory(start = 0, max = 100) {
  const entries: HistoryEntry[] = [
    {
      id: "h-8",
      author: "Dana Rivers",
      created: "2026-10-22T10:00:00Z",
      items: [
        {
          field: "status",
          field_type: "jira",
          from: "To Do",
          to: "In Progress",
          from_category: "new",
          to_category: "indeterminate",
        },
        {
          field: "assignee",
          field_type: "jira",
          from: "Dana Rivers",
          to: "Alex Morgan",
        },
      ],
    },
    {
      id: "h-7",
      author: "Alex Morgan",
      created: "2026-10-21T15:30:00Z",
      items: [
        {
          field: "description",
          field_type: "jira",
          from: "(text changed)",
          to: "(text changed)",
          to_md:
            "## Updated acceptance criteria\n\n- Archive samples after **90 days**\n- " +
            "Preserve audit records",
        },
      ],
    },
    {
      id: "h-6",
      author: "Dana Rivers",
      created: "2026-10-20T09:00:00Z",
      items: [
        { field: "priority", field_type: "jira", from: "Medium", to: "High" },
        {
          field: "labels",
          field_type: "jira",
          from: "triage backend",
          to: "backend ready",
        },
      ],
    },
    {
      id: "h-5",
      author: "Alex Morgan",
      created: "2026-10-19T11:00:00Z",
      items: [
        {
          field: "Sprint",
          field_type: "custom",
          from: "Acme Sprint 23",
          to: "Acme Sprint 24",
        },
        {
          field: "Fix Version",
          field_type: "jira",
          from: "2026.09",
          to: "2026.10",
        },
      ],
    },
    {
      id: "h-4",
      author: "Dana Rivers",
      created: "2026-10-18T09:00:00Z",
      items: [
        { field: "Story Points", field_type: "custom", from: "3", to: "5" },
        { field: "resolution", field_type: "jira", from: "10000", to: "" },
      ],
    },
  ];
  return { total: entries.length, entries: entries.slice(start, start + max) };
}
