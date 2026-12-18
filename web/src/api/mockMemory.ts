import type { Memory, Role } from "@/types";
export function memoryFixtures(
  projectId: string,
  workstreams: { id: string; name: string }[],
  sessionId: string,
) {
  const at = new Date().toISOString(),
    sample = workstreams.find((workstream) => /sample/i.test(workstream.name))?.id ?? "",
    portal = workstreams.find((workstream) => /construction/i.test(workstream.name))?.id ?? "";
  const memories: Memory[] = [
    {
      title: "No Claude attribution",
      body_md: "Do not add Claude attribution or co-author trailers to commits.",
      kind: "rule",
      scope: "project",
      source: "cli",
    },
    {
      title: "Scope fixes to the named service",
      body_md:
        "Apply the requested change to the named service. Check its repository before " +
        "editing sibling services.",
      kind: "rule",
      scope: portal ? "workstream" : "project",
      workstream_id: portal,
      source: "cli",
    },
    {
      title: "Never wait silently",
      body_md:
        "Explain what is blocking progress and report meaningful updates while waiting for " +
        "work to finish.",
      kind: "preference",
      scope: "project",
      source: "cli",
    },
    {
      title: "Production database access",
      body_md:
        "Use the approved MySQL defaults file for production DB access. Keep credentials on " +
        "the laptop and out of command arguments.",
      kind: "procedure",
      scope: sample ? "workstream" : "project",
      workstream_id: sample,
      source: "cli",
    },
    {
      title: "Refresh graphify after structural changes",
      body_md:
        "Run the repository's graphify refresh after changing service boundaries or public APIs.",
      kind: "procedure",
      scope: "project",
      source: "generated",
    },
    {
      title: "Sample lookup uses normalized IDs",
      body_md:
        "Normalize sample identifiers before querying the tracker; legacy imports contain " +
        "mixed case.",
      kind: "gotcha",
      scope: sessionId ? "chat" : "project",
      session_id: sessionId,
      source: "tool",
    },
  ].map(
    (value, i) =>
      ({
        id: `${projectId}-memory-${i}`,
        project_id: projectId,
        workstream_id: "",
        session_id: "",
        source_session_ids: sessionId ? [sessionId] : [],
        source_path:
          value.source === "cli"
            ? "/home/me/.claude-team/projects/" +
              (value.workstream_id ? "-home-me-acme-construction-portal-ui" : "-home-me-acme") +
              `/memory/${i}.md`
            : "",
        pinned: i === 0,
        enabled: true,
        confidence: value.source === "generated" ? 0.88 : 1,
        created_at: at,
        updated_at: at,
        ...value,
      }) as Memory,
  );
  // Sample usage and flags: a used card, a stale never-used card, a similar pair, a conflict pair.
  const day = 86400e3,
    ago = (days: number) => new Date(Date.now() - days * day).toISOString(),
    id = (i: number) => `${projectId}-memory-${i}`;
  Object.assign(memories[0], { use_count: 4, last_used_at: ago(3) });
  Object.assign(memories[3], { created_at: ago(90), updated_at: ago(90) });
  memories.push(
    ...[
      {
        title: "Deploy with make release",
        body_md: "Deploy production with the make release script after tests pass.",
        similar_ids: [id(7)],
      },
      {
        title: "Deploy production with make release",
        body_md: "Deploy production using the make release script once tests pass.",
        similar_ids: [id(6)],
      },
      {
        title: "Always run migrations on deploy",
        body_md: "Always run database migrations automatically during every deploy.",
        conflict_ids: [id(9)],
      },
      {
        title: "Never run migrations on deploy",
        body_md: "Never run database migrations automatically during a deploy; run them by hand.",
        conflict_ids: [id(8)],
      },
    ].map(
      (value, i) =>
        ({
          id: id(6 + i),
          project_id: projectId,
          workstream_id: "",
          session_id: "",
          scope: "project",
          kind: "fact",
          source: "user",
          source_session_ids: [],
          source_path: "",
          pinned: false,
          enabled: true,
          confidence: 1,
          created_at: ago(5),
          updated_at: ago(5),
          use_count: 0,
          last_used_at: "",
          similar_ids: [],
          conflict_ids: [],
          ...value,
        }) as Memory,
    ),
  );
  const roles: Role[] = [
    {
      name: "Acme engineer",
      description:
        "Work across Acme services with repository context and concise progress updates.",
      instructions_md:
        "Act as a Acme engineer. Verify the service boundary, preserve conventions, and " +
        "explain validation.",
      is_project_default: true,
      workstream_ids: [],
    },
    {
      name: "Sample Tracker backend",
      description: "Maintain sample tracking APIs, migrations and data integrity.",
      instructions_md:
        "Focus on Sample Tracker backend invariants, safe migrations, and observable failures.",
      workstream_ids: sample ? [sample] : [],
    },
    {
      name: "Jira triage",
      description: "Turn ticket evidence into clear next actions.",
      instructions_md:
        "Read the linked ticket and related chats. Identify missing evidence and propose " +
        "concrete acceptance checks.",
      workstream_ids: [],
    },
    {
      name: "Prod incident investigator",
      description: "Investigate production incidents with cautious, evidence based steps.",
      instructions_md:
        "Start with read-only evidence and establish a timeline. Use approved database " +
        "defaults files and document findings.",
      workstream_ids: [],
    },
  ].map(
    (value, i) =>
      ({
        id: `${projectId}-role-${i}`,
        project_id: projectId,
        source: "user",
        enabled: true,
        is_project_default: false,
        created_at: at,
        updated_at: at,
        ...value,
      }) as Role,
  );
  return { memories, roles };
}
