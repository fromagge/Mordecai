CREATE TABLE push_subscriptions (
 endpoint TEXT PRIMARY KEY,
 p256dh TEXT NOT NULL,
 auth TEXT NOT NULL,
 label TEXT NOT NULL DEFAULT '',
 subject TEXT NOT NULL,
 created_at INTEGER NOT NULL DEFAULT (unixepoch()),
 last_ok INTEGER NOT NULL DEFAULT 0
);
