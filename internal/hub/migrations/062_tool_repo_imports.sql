-- The content hash of each repo tool (tools/<name>/ in the Mordecai repo) the hub last imported.
-- A tool is imported again only when the repo copy's hash changes, so edits made through
-- save_tool survive restarts until the repo copy changes.
CREATE TABLE tool_repo_imports (
  name TEXT PRIMARY KEY,
  hash TEXT NOT NULL,
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
