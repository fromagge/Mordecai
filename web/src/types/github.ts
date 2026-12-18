export interface PullRequest {
  number: number;
  title: string;
  url: string;
  repo: string;
  author: string;
  author_name?: string;
  state: "OPEN" | "MERGED" | "CLOSED";
  draft: boolean;
  branch: string;
  base: string;
  created: string;
  updated: string;
  review: "APPROVED" | "CHANGES_REQUESTED" | "REVIEW_REQUIRED" | "";
  checks: "SUCCESS" | "FAILURE" | "PENDING" | "ERROR" | "EXPECTED" | "";
  mergeable: "MERGEABLE" | "CONFLICTING" | "UNKNOWN";
  merge_state: string;
  approvals: string[];
  changes_requested_by: string[];
  requested: string[];
  ready_to_merge: boolean;
  comments?: number;
  additions?: number;
  deletions?: number;
  labels?: { name: string; color: string }[];
}
