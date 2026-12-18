-- What background LLM work (digests, chat analysis, memory) spent, per project.
CREATE TABLE background_usage (
  project_id TEXT NOT NULL,
  kind TEXT NOT NULL,
  agent TEXT NOT NULL DEFAULT '',
  model TEXT NOT NULL DEFAULT '',
  cost_usd REAL NOT NULL DEFAULT 0,
  premium_requests INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);
CREATE INDEX background_usage_created ON background_usage(created_at);
