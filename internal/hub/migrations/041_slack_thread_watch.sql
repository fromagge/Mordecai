CREATE TABLE slack_thread_watch (
 node_id TEXT NOT NULL,
 channel TEXT NOT NULL,
 thread_ts TEXT NOT NULL,
 created_at INTEGER NOT NULL DEFAULT (unixepoch()),
 PRIMARY KEY(node_id, channel, thread_ts)
);
