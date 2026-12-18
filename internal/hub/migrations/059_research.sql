-- Research: topics (what is being decided, the current pick and findings) and the investigations
-- that fed them. Personal project only for now; every row is keyed by project_id.
-- pick, findings, columns, rows, sources, not_verified and folded are JSON text.
CREATE TABLE research_topics (
  id INTEGER PRIMARY KEY,
  project_id TEXT NOT NULL,
  slug TEXT NOT NULL,
  name TEXT NOT NULL,
  brief TEXT NOT NULL DEFAULT '',
  notes_md TEXT NOT NULL DEFAULT '',
  pick TEXT NOT NULL DEFAULT 'null',
  findings TEXT NOT NULL DEFAULT '{}',
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  UNIQUE (project_id, slug)
);
CREATE TABLE research_investigations (
  id INTEGER PRIMARY KEY,
  project_id TEXT NOT NULL,
  topic TEXT NOT NULL,
  question TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'done',
  model TEXT NOT NULL DEFAULT '',
  at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now')),
  duration_s INTEGER,
  summary TEXT NOT NULL DEFAULT '',
  answer TEXT NOT NULL DEFAULT '',
  method_md TEXT NOT NULL DEFAULT '',
  columns TEXT NOT NULL DEFAULT '[]',
  rows TEXT NOT NULL DEFAULT '[]',
  sources TEXT NOT NULL DEFAULT '[]',
  not_verified TEXT NOT NULL DEFAULT '[]',
  folded TEXT NOT NULL DEFAULT '[]',
  chat_id TEXT NOT NULL DEFAULT '',
  cost_usd REAL NOT NULL DEFAULT 0,
  origin TEXT NOT NULL DEFAULT 'injected' CHECK (origin IN ('injected','chat')),
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX research_inv_topic ON research_investigations(project_id, topic, at);
CREATE INDEX research_inv_project_at ON research_investigations(project_id, at);
