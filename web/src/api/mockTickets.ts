import type {
  AppState,
  NewSession,
  ServerMsg,
  Session,
  TicketColumn,
  TicketPatch,
  WorkTicket,
  WorkTicketInput,
} from "@/types";
import type { TicketCapture } from "./client";

interface Env {
  state: AppState;
  emit: (message: ServerMsg) => void;
  uid: (prefix: string) => string;
  iso: (ago: number) => string;
  createSession: (session: NewSession) => Promise<Session>;
}

const emptyInput = {
  blob_id: "",
  media_type: "",
  duration: 0,
  transcript: "",
  transcript_status: "" as WorkTicketInput["transcript_status"],
  transcript_error: "",
  text: "",
};

const shot = (label: string, hue: number) =>
  "data:image/svg+xml;utf8," +
  encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" width="640" height="400">` +
      `<rect width="640" height="400" fill="hsl(${hue},30%,18%)"/>` +
      `<rect x="24" y="24" width="592" height="40" rx="6" fill="hsl(${hue},30%,28%)"/>` +
      `<text x="40" y="51" font-family="sans-serif" font-size="18" fill="#ddd">${label}</text>` +
      `<rect x="24" y="88" width="380" height="14" rx="4" fill="hsl(${hue},30%,32%)"/>` +
      `<rect x="24" y="114" width="300" height="14" rx="4" fill="hsl(${hue},30%,32%)"/>` +
      `<rect x="24" y="200" width="592" height="150" rx="8" fill="hsl(${hue},40%,24%)"/></svg>`,
  );

const SEEDS: [string, string, TicketColumn, WorkTicket["type"], WorkTicket["priority"], number][] =
  [
    [
      "Slack card truncates long titles",
      "Titles over two lines overflow.",
      "backlog",
      "bug",
      "low",
      1,
    ],
    [
      "Login loops after OIDC",
      "After signing in the page returns to /login.",
      "ready",
      "bug",
      "high",
      2,
    ],
    [
      "Export the board as CSV",
      "Add an export button to the board.",
      "ready",
      "feature",
      "medium",
      0,
    ],
    [
      "VPN chip shows stale state",
      "The chip stays green after disconnect.",
      "in_progress",
      "bug",
      "medium",
      1,
    ],
    ["Rotate the staging Slack token", "Rotate before Friday.", "done", "chore", "low", 0],
  ];

export function createMockTickets(env: Env) {
  const { state, emit, uid, iso } = env;
  const inputs: Record<string, WorkTicketInput[]> = {};
  const find = (id: string) => state.work_tickets.find((ticket) => ticket.id === id)!;
  const detail = (id: string): WorkTicket => ({
    ...structuredClone(find(id)),
    inputs: structuredClone(inputs[id] ?? []),
  });
  const publish = (ticket: WorkTicket) =>
    emit({ type: "work_ticket.updated", work_ticket: structuredClone(ticket) });

  function counts(ticket: WorkTicket) {
    const list = inputs[ticket.id] ?? [];
    const audio = list.filter((item) => item.kind === "audio");
    ticket.audio_count = audio.length;
    ticket.audio_seconds = audio.reduce((sum, item) => sum + item.duration, 0);
    ticket.image_count = list.filter((item) => item.kind === "image").length;
  }

  function addInputs(ticket: WorkTicket, capture: TicketCapture) {
    const base = { ticket_id: ticket.id, created_at: new Date().toISOString() };
    const list = inputs[ticket.id];
    for (const clip of capture.audio)
      list.push({
        ...emptyInput,
        ...base,
        id: uid("wi"),
        kind: "audio",
        blob_id: URL.createObjectURL(clip.blob),
        media_type: clip.blob.type || "audio/webm",
        duration: clip.duration,
        transcript_status: "pending",
      });
    for (const file of capture.images)
      list.push({
        ...emptyInput,
        ...base,
        id: uid("wi"),
        kind: "image",
        blob_id: URL.createObjectURL(file),
        media_type: file.type,
      });
    if (capture.context.trim())
      list.push({
        ...emptyInput,
        ...base,
        id: uid("wi"),
        kind: "text",
        text: capture.context.trim(),
      });
    counts(ticket);
  }

  function place(ticket: WorkTicket, column: TicketColumn, position?: number) {
    const others = state.work_tickets
      .filter(
        (item) =>
          item.project_id === ticket.project_id && item.column === column && item.id !== ticket.id,
      )
      .sort((first, second) => first.position - second.position);
    others.splice(
      position === undefined ? others.length : Math.min(position, others.length),
      0,
      ticket,
    );
    ticket.column = column;
    others.forEach((item, index) => {
      item.position = index;
      if (item !== ticket) publish(item);
    });
  }

  function finish(id: string) {
    const ticket = state.work_tickets.find((item) => item.id === id);
    if (!ticket) return;
    const list = inputs[id] ?? [];
    for (const input of list)
      if (input.kind === "audio" && !input.transcript) {
        input.transcript = "Fake transcript: the login page redirects in a loop after signing in.";
        input.transcript_status = "done";
      }
    const context = list.find((item) => item.kind === "text")?.text ?? "";
    const first = context.split("\n")[0].trim();
    const firstTime = !ticket.body_md;
    ticket.title = first ? first.slice(0, 60) : "Login loops after OIDC";
    ticket.type = !first || /bug|broken|crash|loop|error/i.test(context) ? "bug" : "task";
    ticket.priority = "medium";
    ticket.labels = ["mock", ticket.type];
    ticket.body_md = [
      "## Summary",
      ticket.title,
      "",
      "## Context",
      context || "Captured by voice.",
      "",
      "## Acceptance criteria",
      "- [ ] The reported behaviour no longer happens",
      "- [ ] A regression test covers it",
      "",
      "## Open questions",
      "- Does it happen for every account?",
      "",
      "## Notes for the agent",
      "Likely in the auth callback handler.",
    ].join("\n");
    ticket.status = "ready";
    ticket.error = "";
    ticket.updated_at = new Date().toISOString();
    counts(ticket);
    if (firstTime && ticket.column === "backlog") place(ticket, "ready");
    publish(ticket);
  }

  SEEDS.forEach(([title, context, column, type, priority, images], index) => {
    const id = `wt-seed-${index + 1}`;
    const created = iso(86400e3 * (6 - index));
    state.work_tickets.push({
      id,
      project_id: "p1",
      key: `MOR-${index + 7}`,
      title,
      type,
      priority,
      labels: [type],
      column,
      position: index,
      body_md:
        `## Summary\n${title}\n\n## Context\n${context}\n\n` +
        "## Acceptance criteria\n- [ ] Fixed\n- [ ] Covered by a test\n",
      status: "ready",
      error: "",
      session_id: "",
      created_at: created,
      updated_at: created,
      audio_count: 0,
      audio_seconds: 0,
      image_count: 0,
    });
    const base = { ticket_id: id, created_at: created };
    inputs[id] = [{ ...emptyInput, ...base, id: `${id}-t`, kind: "text", text: context }];
    if (index === 1 || index === 3)
      inputs[id].push({
        ...emptyInput,
        ...base,
        id: `${id}-a`,
        kind: "audio",
        media_type: "audio/webm",
        duration: index === 1 ? 42 : 18,
        transcript: `${context} (voice note)`,
        transcript_status: "done",
      });
    for (let i = 0; i < images; i++)
      inputs[id].push({
        ...emptyInput,
        ...base,
        id: `${id}-i${i}`,
        kind: "image",
        blob_id: shot(title, 200 + index * 40),
        media_type: "image/svg+xml",
      });
    counts(find(id));
  });

  return {
    workTickets: async (projectId: string): Promise<WorkTicket[]> =>
      structuredClone(state.work_tickets.filter((ticket) => ticket.project_id === projectId)),
    workTicket: async (_projectId: string, id: string) => detail(id),
    createWorkTicket: async (projectId: string, capture: TicketCapture) => {
      const number = state.work_tickets.filter((item) => item.project_id === projectId).length + 7;
      const id = uid("wt");
      const ticket: WorkTicket = {
        id,
        project_id: projectId,
        key: `MOR-${number}`,
        title: capture.context.trim().split("\n")[0].slice(0, 60) || "Voice note",
        type: "task",
        priority: "medium",
        labels: [],
        column: "backlog",
        position: -number,
        body_md: "",
        status: "processing",
        error: "",
        session_id: "",
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        audio_count: 0,
        audio_seconds: 0,
        image_count: 0,
      };
      state.work_tickets.push(ticket);
      inputs[id] = [];
      addInputs(ticket, capture);
      publish(ticket);
      setTimeout(() => finish(id), 900);
      return detail(id);
    },
    addWorkTicketInputs: async (_projectId: string, id: string, capture: TicketCapture) => {
      const ticket = find(id);
      addInputs(ticket, capture);
      publish(ticket);
      return detail(id);
    },
    updateWorkTicket: async (_projectId: string, id: string, patch: TicketPatch) => {
      const ticket = find(id);
      const { column, position, ...rest } = patch;
      Object.assign(ticket, rest, { updated_at: new Date().toISOString() });
      if (column || position !== undefined) place(ticket, column ?? ticket.column, position);
      publish(ticket);
      return detail(id);
    },
    deleteWorkTicket: async (_projectId: string, id: string) => {
      state.work_tickets = state.work_tickets.filter((ticket) => ticket.id !== id);
      emit({ type: "work_ticket.deleted", id });
    },
    reprocessWorkTicket: async (_projectId: string, id: string) => {
      const ticket = find(id);
      ticket.status = "processing";
      ticket.error = "";
      publish(ticket);
      setTimeout(() => finish(id), 900);
      return detail(id);
    },
    startWorkTicketChat: async (projectId: string, id: string) => {
      const ticket = find(id);
      const session = await env.createSession({
        project_id: projectId,
        prompt: `# ${ticket.key}: ${ticket.title}\n\n${ticket.body_md}`,
      } as NewSession);
      ticket.session_id = session.id;
      place(ticket, "in_progress");
      publish(ticket);
      return session;
    },
    editWorkTicketInput: async (
      _projectId: string,
      id: string,
      inputId: string,
      fields: { text?: string; transcript?: string },
    ) => {
      const input = inputs[id].find((item) => item.id === inputId)!;
      Object.assign(input, fields);
      if (fields.transcript !== undefined) input.transcript_status = "edited";
      return detail(id);
    },
    deleteWorkTicketInput: async (_projectId: string, id: string, inputId: string) => {
      inputs[id] = inputs[id].filter((item) => item.id !== inputId);
      counts(find(id));
      publish(find(id));
      return detail(id);
    },
  };
}
