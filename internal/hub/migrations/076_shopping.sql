-- Personal's Shopping list: things to buy, kept out of the chats.
CREATE TABLE shopping_items (
  id INTEGER PRIMARY KEY,
  project_id TEXT NOT NULL,
  text TEXT NOT NULL,
  note TEXT NOT NULL DEFAULT '',
  done INTEGER NOT NULL DEFAULT 0,
  created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%SZ','now'))
);
CREATE INDEX shopping_items_project ON shopping_items(project_id, done, id);
