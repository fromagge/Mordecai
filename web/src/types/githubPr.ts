import type { PullRequest } from "./index";
import { type DiffThread } from "@/features/github/diff/diffParse";

export type Comment = {
  author: { login: string; __typename?: string; avatarUrl?: string };
  body: string;
  createdAt: string;
  submittedAt: string;
  state: string;
  url: string;
};
export type Thread = DiffThread & {
  viewerCanResolve: boolean;
  viewerCanUnresolve: boolean;
  comments: { nodes: Comment[] };
};
export interface Detail extends PullRequest {
  body: string;
  head_oid: string;
  viewer_can_merge: boolean;
  viewer_did_approve: boolean;
  merge_methods: string[];
  merge_blockers: string[];
  commits_count: number;
  files_count: number;
  truncated: boolean;
  commits: {
    commit: {
      oid: string;
      messageHeadline: string;
      url: string;
      committedDate?: string;
      author: { name: string; avatarUrl?: string; user?: { login: string } };
      statusCheckRollup?: { state: string };
    };
  }[];
  files: { path: string; additions: number; deletions: number; changeType: string }[];
  check_runs: {
    name: string;
    state: string;
    url: string;
    duration: number;
    suite?: string;
    event?: string;
  }[];
  reviews: Comment[];
  timeline: Comment[];
  threads: Thread[];
  assignees?: string[];
}
export type Tab = "conversation" | "commits" | "checks" | "files";
