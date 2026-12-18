-- The toolbox: reusable scripts agents (or people) wrote. scope is 'shared' (every project) or
-- 'project' (project_id only). platforms and files are JSON text.
CREATE TABLE tools (
  name TEXT PRIMARY KEY,
  summary TEXT NOT NULL DEFAULT '',
  scope TEXT NOT NULL DEFAULT 'project',
  project_id TEXT NOT NULL DEFAULT '',
  platforms TEXT NOT NULL DEFAULT '["linux","macos"]',
  tool_md TEXT NOT NULL DEFAULT '',
  run TEXT NOT NULL DEFAULT '',
  files TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX tools_project ON tools(project_id);
CREATE TABLE tool_versions (
  name TEXT NOT NULL,
  version INTEGER NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  detail TEXT NOT NULL DEFAULT '',
  session_id TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  PRIMARY KEY (name, version)
);
CREATE TABLE tool_uses (
  name TEXT NOT NULL,
  session_id TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX tool_uses_name ON tool_uses(name, at);
