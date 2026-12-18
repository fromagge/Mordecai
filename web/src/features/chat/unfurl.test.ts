import { describe, expect, it } from "vitest";
import { externalAction, slackLinksInText, splitSlackLinks } from "./unfurl";
import type { ToolCall } from "@/types/trace";

const tool = (
  name: string,
  input: Record<string, any>,
  text: string,
  isError = false,
): ToolCall => ({ kind: "tool", id: "t", name, input, children: [], result: { text, isError } });

describe("externalAction", () => {
  it("reads gh pr review approvals from the command output", () => {
    const externalActionItem = externalAction(
      tool(
        "Bash",
        { command: `cd ~/delta && gh pr review 3162 --approve --body "Minor notes:\\n- tests"` },
        "✓ Approved pull request example/delta-elvis-web-app#3162",
      ),
    );
    expect(externalActionItem).toMatchObject({
      service: "github",
      verb: "Approved",
      url: "https://github.com/example/delta-elvis-web-app/pull/3162",
      github: { repo: "example/delta-elvis-web-app", number: 3162 },
    });
    expect(externalActionItem?.body).toContain("Minor notes");
  });
  it("uses --repo when gh prints nothing, and knows request-changes", () => {
    expect(
      externalAction(
        tool("Bash", { command: "gh pr review 7 -R acme/api --request-changes -b 'fix it'" }, ""),
      ),
    ).toMatchObject({
      verb: "Requested changes on",
      url: "https://github.com/acme/api/pull/7",
      body: "fix it",
    });
  });
  it("keeps the comment URL gh pr comment prints", () => {
    expect(
      externalAction(
        tool(
          "Bash",
          { command: "gh pr comment 12 --body 'LGTM'" },
          "https://github.com/acme/api/pull/12#issuecomment-99\n",
        ),
      ),
    ).toMatchObject({
      verb: "Commented on",
      url: "https://github.com/acme/api/pull/12#issuecomment-99",
    });
  });
  it("reads gh api review posts", () => {
    expect(
      externalAction(
        tool(
          "Bash",
          { command: "gh api repos/acme/api/pulls/5/reviews -f event=APPROVE -f body=ok" },
          `{"html_url":"https://github.com/acme/api/pull/5#pullrequestreview-1","body":"ok"}`,
        ),
      ),
    ).toMatchObject({
      verb: "Approved",
      url: "https://github.com/acme/api/pull/5#pullrequestreview-1",
    });
  });
  it("ignores reads, failures and unrelated commands", () => {
    expect(
      externalAction(tool("Bash", { command: "gh pr view 3162 --json state" }, "{}")),
    ).toBeUndefined();
    expect(
      externalAction(tool("Bash", { command: "gh api repos/acme/api/pulls/5/comments" }, "[]")),
    ).toBeUndefined();
    expect(
      externalAction(tool("Bash", { command: "gh pr review 1 --approve -R a/b" }, "error", true)),
    ).toBeUndefined();
    expect(
      externalAction(
        tool(
          "mcp__github__get_pull_request_reviews",
          { owner: "a", repo: "b", pullNumber: 1 },
          "[]",
        ),
      ),
    ).toBeUndefined();
  });
  it("reads GitHub MCP reviews and comments", () => {
    expect(
      externalAction(
        tool(
          "mcp__github__create_pull_request_review",
          { owner: "acme", repo: "api", pullNumber: 9, event: "APPROVE", body: "nice" },
          "{}",
        ),
      ),
    ).toMatchObject({ verb: "Approved", url: "https://github.com/acme/api/pull/9", body: "nice" });
    expect(
      externalAction(
        tool(
          "mcp__github__add_issue_comment",
          { owner: "acme", repo: "api", issue_number: 4, body: "hi" },
          `{"html_url":"https://github.com/acme/api/issues/4#issuecomment-5"}`,
        ),
      ),
    ).toMatchObject({
      verb: "Commented on",
      url: "https://github.com/acme/api/issues/4#issuecomment-5",
    });
  });
  it("reads Slack posts and replies", () => {
    expect(
      externalAction(
        tool(
          "mcp__slack__slack_post_message",
          { channel_id: "C1", text: "Shipped" },
          `{"ok":true,"channel":"C1","ts":"1792700000.000100"}`,
        ),
      ),
    ).toMatchObject({
      service: "slack",
      verb: "Posted in",
      slack: { channel: "C1", ts: "1792700000.000100" },
      body: "Shipped",
    });
    expect(
      externalAction(
        tool(
          "mcp__slack__slack_reply_to_thread",
          { channel_id: "C1", thread_ts: "1.2", text: "ok" },
          "Posted https://acme.slack.com/archives/C1/p1792700000000200?thread_ts=1.2",
        ),
      ),
    ).toMatchObject({
      verb: "Replied in",
      url: "https://acme.slack.com/archives/C1/p1792700000000200?thread_ts=1.2",
      slack: { thread: "1.2" },
    });
    expect(
      externalAction(
        tool(
          "mcp__switchboard__slack_send_message",
          { text: "on it", reply_to: "https://acme.slack.com/archives/C1/p1792700000000200" },
          `{"channel":"C1","ts":"1792700000.000300","thread_ts":"1792700000.000200",` +
            `"permalink":"https://acme.slack.com/archives/C1/p1792700000000300"}`,
        ),
      ),
    ).toMatchObject({
      service: "slack",
      verb: "Replied in",
      url: "https://acme.slack.com/archives/C1/p1792700000000300",
      slack: { channel: "C1", ts: "1792700000.000300", thread: "1792700000.000200" },
      body: "on it",
    });
    expect(
      externalAction(tool("mcp__slack__slack_get_channel_history", { channel_id: "C1" }, "{}")),
    ).toBeUndefined();
  });
  it("reads Jira comments from MCP and the CLI", () => {
    expect(
      externalAction(
        tool(
          "mcp__atlassian__addCommentToJiraIssue",
          { cloudId: "x", issueIdOrKey: "MER-587", commentBody: "Done" },
          `{"id":"10042"}`,
        ),
      ),
    ).toMatchObject({
      service: "jira",
      verb: "Commented on",
      body: "Done",
      jira: { key: "MER-587", commentId: "10042" },
    });
    expect(
      externalAction(tool("mcp__atlassian__getJiraIssue", { issueIdOrKey: "MER-587" }, "{}")),
    ).toBeUndefined();
    expect(
      externalAction(
        tool(
          "Bash",
          { command: `acli jira workitem comment create --key MER-1 --body "hi"` },
          "Comment added",
        ),
      ),
    ).toMatchObject({ jira: { key: "MER-1" }, body: "hi" });
  });
  it("finds Slack message links in chat text", () => {
    const url = "https://acme.slack.com/archives/C092EGWU66T/p1794244665840219";
    const reply =
      "https://acme.slack.com/archives/C1/p1792700000000200?thread_ts=1792700000.000100";
    expect(slackLinksInText(`Posted it: ${url} and ${url}, see ${reply}.`)).toEqual([
      {
        service: "slack",
        verb: "Message in",
        url,
        slack: { channel: "C092EGWU66T", ts: "1794244665.840219" },
      },
      {
        service: "slack",
        verb: "Reply in",
        url: reply,
        slack: { channel: "C1", ts: "1792700000.000200", thread: "1792700000.000100" },
      },
    ]);
    expect(slackLinksInText("no links here")).toEqual([]);
  });
});

describe("splitSlackLinks", () => {
  it("takes the link out and keeps what the user wrote", () => {
    const { actions, rest } = splitSlackLinks(
      "https://x.slack.com/archives/C1/p1796921990366399?thread_ts=1796666128.062169 please fix",
    );
    expect(actions).toHaveLength(1);
    expect(actions[0].slack?.ts).toBe("1796921990.366399");
    expect(rest).toBe("please fix");
  });
  it("leaves plain text alone", () => {
    expect(splitSlackLinks("no link").rest).toBe("no link");
  });
});
