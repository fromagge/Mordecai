-- PRs each node's GitHub account opened, any state, synced from GitHub search. The Overview's
-- "PRs created" counts these so PRs opened outside Mordecai chats are included.
CREATE TABLE github_prs (
  node_id TEXT NOT NULL,
  url TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  PRIMARY KEY (node_id, url)
);
CREATE INDEX github_prs_created ON github_prs(created_at);
CREATE INDEX github_prs_url ON github_prs(url);
