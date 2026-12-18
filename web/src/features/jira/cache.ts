import { useSyncExternalStore } from "react";
import { createSubscribers } from "@/lib/subscribers";

const types = new Map<string, string>();
const issueTypeSubscribers = createSubscribers();
export function rememberIssueTypes(projectId: string, issues: { key: string; type?: string }[]) {
  let changed = false;
  for (const issue of issues) {
    const key = `${projectId}:${issue.key}`;
    if (issue.type && types.get(key) !== issue.type) {
      types.set(key, issue.type);
      changed = true;
    }
  }
  if (changed) issueTypeSubscribers.notify();
}
export function useIssueType(projectId?: string, issueKey?: string) {
  const snapshot = () => types.get(`${projectId}:${issueKey}`);
  return useSyncExternalStore(issueTypeSubscribers.subscribe, snapshot, snapshot);
}
