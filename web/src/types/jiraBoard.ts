import type { JiraIssueSummary } from "./index";

export interface Epic {
  key: string;
  name: string;
  color?: string;
}
export interface BoardIssue {
  issue: JiraIssueSummary;
  status_id: string;
  points: number | null;
  epic?: Epic;
  versions?: string[];
  flagged?: boolean;
  subtasks?: number;
  assignee_id?: string;
  assignee_avatar?: string;
}
interface Sprint {
  id: number;
  name: string;
  state: "active" | "future";
  goal?: string;
  start?: string;
  end?: string;
  origin_board?: string;
  issues: BoardIssue[];
}
export interface Column {
  name: string;
  status_ids: string[];
  max?: number;
}
export interface JiraBoardData {
  id: number;
  name: string;
  type: string;
  project_key?: string;
  project_name?: string;
  columns: Column[];
  sprints: Sprint[];
  backlog: BoardIssue[];
  issues?: BoardIssue[];
  me?: { id: string; name: string };
}
export interface Filters {
  q: string;
  people: string[];
  epics: string[];
  types: string[];
  labels: string[];
  versions: string[];
}
export type Group = "none" | "assignee" | "epic" | "story";
