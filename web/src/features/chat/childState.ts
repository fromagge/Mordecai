export type ChildChip = "working" | "waiting" | "done" | "stopped";

/** One handoff child as the hub lists it for its parent chat. */
export interface ChildInfo {
  id: string;
  title: string;
  /** The session status, or "deleted" once the chat is gone. */
  status: string;
  outcome?: string;
  one_line?: string;
  ended_at?: string;
  deleted?: boolean;
}

export const chipLabel: Record<ChildChip, string> = {
  working: "Working",
  waiting: "Waiting on you",
  done: "Done",
  stopped: "Stopped",
};

/** The chip a parent chat shows for a child: its status together with the analysis outcome. */
export function childChip(child: Pick<ChildInfo, "status" | "outcome" | "deleted">): ChildChip {
  if (child.outcome === "done") return "done";
  if (child.outcome === "abandoned") return "stopped";
  if (child.deleted || child.status === "deleted") return "stopped";
  if (child.status === "running" || child.status === "starting") return "working";
  if (child.status === "exited") return "stopped";
  return "waiting";
}
