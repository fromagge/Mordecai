// Readability guard rails for web/src. Run with `npm run lint` from web/.
// The toolchain lives in web/eslint/ (see its package.json for why).
import tseslint from "typescript-eslint";
import reactHooks from "eslint-plugin-react-hooks";

export default tseslint.config(
  { ignores: ["dist/**", "eslint/**", "node_modules/**"] },
  {
    files: ["src/**/*.{ts,tsx}"],
    languageOptions: { parser: tseslint.parser },
    plugins: { "react-hooks": reactHooks },
    rules: {
      // Names say what a thing is: no `s`, `p`, `t`. Loop indices `i`/`j` and `_` are fine.
      "id-length": ["error", { min: 2, exceptions: ["i", "j", "_"], properties: "never" }],
      // One screenful of ideas per file; split a bigger file by responsibility.
      "max-lines": ["error", { max: 400, skipBlankLines: true, skipComments: true }],
      "no-duplicate-imports": "error",
      "react-hooks/rules-of-hooks": "error",
      "react-hooks/exhaustive-deps": "warn",
    },
  },
  {
    // Each of these is one component (or one hook-heavy function) that is still over the limit
    // after the file-level split; it needs decomposing into hooks and sub-components, which
    // cannot be done mechanically without risking behavior. Reported as warnings, not errors,
    // so they stay visible. Remove a file from this list once it fits; do not add new ones.
    files: [
      "src/api/client.ts",
      "src/features/chat/ChatView.tsx",
      "src/features/chat/trace.ts",
      "src/features/github/PrPage.tsx",
      "src/features/jira/IssueDetail.tsx",
      "src/features/jira/JiraPage.tsx",
      "src/features/jira/SprintBoard.tsx",
      "src/features/memory/AgentMemoryBrowser.tsx",
      "src/features/memory/MemoryPage.tsx",
      "src/features/rail/ProjectTree.tsx",
      "src/features/rail/Rail.tsx",
      "src/features/slack/Conversation.tsx",
      "src/features/slack/MessageRow.tsx",
      "src/features/slack/PrList.tsx",
      "src/features/slack/SlackPage.tsx",
      "src/store/StoreProvider.tsx",
    ],
    rules: { "max-lines": ["warn", { max: 400, skipBlankLines: true, skipComments: true }] },
  },
  {
    // Fixture data and tests are long by nature.
    files: ["src/api/mock*.ts", "src/api/fixtures/**", "src/**/*.test.{ts,tsx}"],
    rules: { "max-lines": "off" },
  },
);
