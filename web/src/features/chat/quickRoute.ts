// MOCK-ONLY client-side routing rules for the Quick chat draft. The real version would run on
// the hub (rules, then a model fallback); this just lets the draft show a live routing hint.

export interface QuickRoute {
  /** Project name as it appears in the project list. */
  project: string;
  /** What was recognised, e.g. "Slack link". */
  reason: string;
}

const RULES: Array<[RegExp, QuickRoute]> = [
  [/affirm(?:\.enterprise)?\.slack\.com/i, { project: "Beta", reason: "Slack link" }],
  [/\bMAE-\d+/, { project: "Beta", reason: "Jira key" }],
  [/github\.com\/Affirm\b/i, { project: "Beta", reason: "GitHub link" }],
  [/(?:grid-)?gamma(?:\.enterprise)?\.slack\.com/i, { project: "Delta", reason: "Slack link" }],
  [/\bPROJ-\d+/, { project: "Delta", reason: "Jira key" }],
  [/github\.com\/Delta-Co\b/i, { project: "Delta", reason: "GitHub link" }],
  [/\bMP-\d+/, { project: "Acme", reason: "Jira key" }],
  [/(?:facebook|tiktok|instagram|youtube)\.com/i, { project: "Personal", reason: "Video link" }],
];

export function quickRoute(text: string): QuickRoute | null {
  for (const [pattern, route] of RULES) if (pattern.test(text)) return route;
  return null;
}
