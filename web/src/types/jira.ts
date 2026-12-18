export interface JiraIssueSummary {
  key: string;
  summary: string;
  status: string;
  status_category: string;
  priority?: string;
  type?: string;
  updated: string;
  url: string;
  assignee?: string;
  created?: string;
  labels?: string[];
  parent_key?: string;
  sprint?: string;
}

export interface JiraComment {
  id?: string;
  author: string;
  created: string;
  updated?: string;
  body?: string;
  body_md?: string;
}

export interface JiraIssue {
  key: string;
  summary: string;
  status: string;
  status_category?: string;
  priority?: string;
  type?: string;
  updated?: string;
  url: string;
  assignee?: string;
  description?: string;
  description_md?: string;
  comments: JiraComment[];
  reporter?: string;
  created?: string;
  due?: string;
  labels?: string[];
  components?: string[];
  fix_versions?: string[];
  sprint?: string;
  story_points?: number | null;
  parent?: JiraIssueSummary;
  subtasks?: JiraIssueSummary[];
  links?: {
    type: string;
    direction: "inward" | "outward";
    label: string;
    key: string;
    summary: string;
    type_name: string;
    status: string;
    status_category: string;
  }[];
  attachments?: { filename: string; size: number; created: string; author: string; mime: string }[];
}

export interface JiraTransition {
  id: string;
  name: string;
  to?: { id?: string; name: string };
}
