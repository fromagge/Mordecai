import type { ToolCall } from "@/types/trace";

// Something a chat did on another service (an approval, a comment, a Slack
// post) that the transcript shows as a link preview.
export interface ExternalAction {
  service: "github" | "slack" | "jira";
  verb: string;
  url?: string;
  body?: string;
  github?: { repo: string; number: number };
  slack?: { channel: string; ts?: string; thread?: string };
  jira?: { key: string; commentId?: string };
}

const GH_PR = /https:\/\/github\.com\/([\w.-]+\/[\w.-]+)\/(?:pull|issues)\/(\d+)(?:[#?][\w=&.-]*)?/;
const GH_REF = /\b([\w.-]+\/[\w.-]+)#(\d+)\b/;
const SLACK_LINK = /https:\/\/[\w.-]+\.slack\.com\/archives\/[A-Z0-9]+\/p\d{16}(?:\?[\w=&.%-]*)?/;
const JIRA_KEY = /\b([A-Z][A-Z0-9]+-\d+)\b/;
const JIRA_BROWSE = /https:\/\/[\w.-]+\/browse\/[A-Z][A-Z0-9]+-\d+(?:\?[\w=&.%-]*)?/;

const callback = (data: unknown) =>
  typeof data === "string" ? data : typeof data === "number" ? String(data) : "";

function json(text: string): Record<string, any> | undefined {
  try {
    const parseItem = JSON.parse(text);
    return parseItem && typeof parseItem === "object" && !Array.isArray(parseItem)
      ? parseItem
      : undefined;
  } catch {
    return undefined;
  }
}

// Flag value from a shell command: --body "x", -b 'x', --body=x.
function flag(cmd: string, ...names: string[]): string | undefined {
  for (const text of names) {
    const matchItem = cmd.match(
      new RegExp(`(?:^|\\s)${text}(?:=|\\s+)(?:"((?:[^"\\\\]|\\\\.)*)"|'([^']*)'|(\\S+))`),
    );
    if (matchItem)
      return (matchItem[1] ?? matchItem[2] ?? matchItem[3])?.replace(/\\(["\\$`])/g, "$1");
  }
  return undefined;
}

function githubFromCommand(cmd: string, out: string): ExternalAction | undefined {
  const review = /\bgh\s+pr\s+review\b/.test(cmd);
  const comment = /\bgh\s+(?:pr|issue)\s+comment\b/.test(cmd);
  const api =
    /\bgh\s+api\b[^|;&]*\/(?:reviews|comments)\b/.test(cmd) &&
    /(?:-X\s*POST|--method\s+POST|\s-[fF]\s|--field|--raw-field|--input)/.test(cmd);
  if (!review && !comment && !api) return undefined;
  const body = flag(cmd, "--body", "-b");
  let verb = "Commented on";
  if (review || api) {
    const event = (
      flag(cmd, "-f event", "-F event", "--field event", "--raw-field event") ??
      cmd.match(/event=(\w+)/)?.[1] ??
      ""
    ).toUpperCase();
    verb =
      /(?:^|\s)(?:--approve|-a)\b/.test(cmd) || event === "APPROVE"
        ? "Approved"
        : /(?:^|\s)(?:--request-changes|-r)\b/.test(cmd) || event === "REQUEST_CHANGES"
          ? "Requested changes on"
          : review || event
            ? "Reviewed"
            : "Commented on";
  }
  const res = json(out);
  const link =
    callback(res?.html_url).match(GH_PR)?.[0] ?? out.match(GH_PR)?.[0] ?? cmd.match(GH_PR)?.[0];
  let repo = "",
    number = 0;
  const matchItem = link?.match(GH_PR);
  if (matchItem) {
    repo = matchItem[1];
    number = Number(matchItem[2]);
  } else {
    const ref = out.match(GH_REF);
    const apiPath = cmd.match(/repos\/([\w.-]+\/[\w.-]+)\/(?:pulls|issues)\/(\d+)/);
    if (ref) {
      repo = ref[1];
      number = Number(ref[2]);
    } else if (apiPath) {
      repo = apiPath[1];
      number = Number(apiPath[2]);
    } else {
      const flagItem = flag(cmd, "--repo", "-R");
      const matchItem = cmd.match(/\bgh\s+(?:pr|issue)\s+(?:review|comment)\s+(\d+)/)?.[1];
      if (flagItem && matchItem) {
        repo = flagItem;
        number = Number(matchItem);
      }
    }
  }
  if (!repo || !number) return undefined;
  return {
    service: "github",
    verb,
    url: link ?? `https://github.com/${repo}/pull/${number}`,
    body: body ?? (callback(res?.body) || undefined),
    github: { repo, number },
  };
}

function githubFromTool(
  tool: string,
  input: Record<string, any>,
  out: string,
): ExternalAction | undefined {
  if (
    !/review|comment/.test(tool) ||
    /^(?:get|list|search|read)/.test(tool) ||
    (/pending/.test(tool) && !/submit/.test(tool))
  )
    return undefined;
  const res = json(out);
  const owner = callback(input.owner),
    name = callback(input.repo);
  const number = Number(
    input.pullNumber ?? input.pull_number ?? input.issue_number ?? input.issueNumber ?? 0,
  );
  const link = callback(res?.html_url).match(GH_PR)?.[0] ?? out.match(GH_PR)?.[0];
  const matchItem = link?.match(GH_PR);
  const repo = matchItem?.[1] ?? (owner && name ? `${owner}/${name}` : "");
  const count = matchItem ? Number(matchItem[2]) : number;
  if (!repo || !count) return undefined;
  const event = callback(input.event).toUpperCase();
  const verb =
    event === "APPROVE"
      ? "Approved"
      : event === "REQUEST_CHANGES"
        ? "Requested changes on"
        : /review/.test(tool)
          ? "Reviewed"
          : "Commented on";
  return {
    service: "github",
    verb,
    url: link ?? `https://github.com/${repo}/pull/${count}`,
    body: callback(input.body) || undefined,
    github: { repo, number: count },
  };
}

function slackFromTool(
  tool: string,
  input: Record<string, any>,
  out: string,
): ExternalAction | undefined {
  if (!/(?:post|send|reply)/.test(tool) || /(?:schedule|draft|reaction)/.test(tool))
    return undefined;
  const res = json(out);
  const channel = callback(input.channel_id ?? input.channel ?? res?.channel);
  const ts = callback(res?.ts ?? res?.message?.ts ?? out.match(/"ts"\s*:\s*"(\d+\.\d+)"/)?.[1]);
  const url = callback(res?.permalink).match(SLACK_LINK)?.[0] ?? out.match(SLACK_LINK)?.[0];
  if (!url && !channel) return undefined;
  const thread = callback(input.thread_ts ?? input.reply_to ?? res?.thread_ts);
  const parent = threadTs(input.thread_ts, res?.thread_ts, input.reply_to);
  return {
    service: "slack",
    verb: thread ? "Replied in" : "Posted in",
    url,
    body: callback(input.text ?? input.message ?? input.markdown_text) || undefined,
    slack: { channel, ts: ts || undefined, ...(parent && { thread: parent }) },
  };
}

// The parent message's ts: given directly, or read from a permalink
// (".../p1792700000000200" -> "1792700000.000200").
function threadTs(...from: unknown[]) {
  for (const data of from) {
    const callbackItem = callback(data);
    if (/^\d+\.\d+$/.test(callbackItem)) return callbackItem;
    const matchItem = callbackItem.match(/\/p(\d{10})(\d{6})(?:\?|$)/);
    if (matchItem) return `${matchItem[1]}.${matchItem[2]}`;
  }
  return undefined;
}

function jiraAction(key: string, out: string, body?: string): ExternalAction {
  const commentId = callback(json(out)?.id) || undefined;
  return {
    service: "jira",
    verb: "Commented on",
    url: out.match(JIRA_BROWSE)?.[0],
    body,
    jira: { key, commentId },
  };
}

export function externalAction(toolCall: ToolCall): ExternalAction | undefined {
  if (!toolCall.result || toolCall.result.isError) return undefined;
  const out = toolCall.result.text ?? "";
  const input = toolCall.input ?? {};
  if (toolCall.name === "Bash" || toolCall.name === "bash" || toolCall.name === "shell") {
    const cmd = callback(input.command);
    const gh = githubFromCommand(cmd, out);
    if (gh) return gh;
    const key = cmd.match(JIRA_KEY)?.[1];
    if (
      (key && /\b(?:acli\s+jira|jira\s+issue)\b[^|;&]*\bcomment\b/.test(cmd)) ||
      (key &&
        /\/rest\/api\/\d\/issue\/[A-Z][A-Z0-9]+-\d+\/comment\b/.test(cmd) &&
        /(?:-X\s*POST|--data|-d\s)/.test(cmd))
    )
      return jiraAction(key!, out, flag(cmd, "--body", "-b"));
    return undefined;
  }
  const name = toolCall.name.toLowerCase();
  const tool = (name.startsWith("mcp__") ? name.split("__").slice(2).join("__") : name).replace(
    /-/g,
    "_",
  );
  const server = name.startsWith("mcp__")
    ? (name.split("__")[1] ?? "")
    : (toolCall.display?.server?.toLowerCase() ?? name);
  if (/slack/.test(server) || /^slack_/.test(tool)) return slackFromTool(tool, input, out);
  if (/github/.test(server) || /^github_/.test(tool)) return githubFromTool(tool, input, out);
  if (/atlassian|jira/.test(server) || /jira/.test(tool)) {
    if (!/comment/.test(tool) || /^(?:get|list|search)/.test(tool)) return undefined;
    const key = callback(
      input.issueIdOrKey ?? input.issue_key ?? input.issueKey ?? input.key,
    ).match(JIRA_KEY)?.[1];
    return key
      ? jiraAction(
          key,
          out,
          callback(input.commentBody ?? input.body ?? input.comment) || undefined,
        )
      : undefined;
  }
  return undefined;
}

// Slack message links in chat text ("I posted it in the thread: https://x.slack.com/archives/...")
// become previews too. The card opens the message in Slack here when the node has Slack.
export function slackLinksInText(text: string): ExternalAction[] {
  const seen = new Set<string>();
  const out: ExternalAction[] = [];
  for (const found of text.match(new RegExp(SLACK_LINK.source, "g")) ?? []) {
    const url = found.replace(/[.%-]+$/, "");
    const parts = url.match(/\/archives\/([A-Z0-9]+)\/p(\d{10})(\d{6})/);
    if (!parts || seen.has(url)) continue;
    seen.add(url);
    const ts = `${parts[2]}.${parts[3]}`;
    const thread = url.match(/[?&]thread_ts=(\d+\.\d+)/)?.[1];
    out.push({
      service: "slack",
      verb: thread && thread !== ts ? "Reply in" : "Message in",
      url,
      slack: { channel: parts[1], ts, ...(thread && thread !== ts && { thread }) },
    });
  }
  return out;
}

// A message that carries Slack links: the messages they point at, and what the user wrote around
// them (the links themselves taken out).
export function splitSlackLinks(text: string): { actions: ExternalAction[]; rest: string } {
  const actions = slackLinksInText(text);
  if (!actions.length) return { actions, rest: text };
  const rest = text
    .replace(new RegExp(SLACK_LINK.source, "g"), "")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/[ \t]{2,}/g, " ")
    .trim();
  return { actions, rest };
}
