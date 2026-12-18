-- Which local model routes a project's new chats: "jeff" (the classifier, only when the GPU is free)
-- or "qwen" (the queued router; the chat waits in "routing" up to two minutes).
ALTER TABLE projects ADD COLUMN route_with TEXT NOT NULL DEFAULT 'jeff';
UPDATE projects SET route_with='qwen' WHERE name='Personal';

-- A chat created before it can start: its voice note is still being transcribed, or its routing is
-- still queued. The request is kept so the hub can finish the start after a restart or a Retry.
CREATE TABLE chat_pending (
 session_id TEXT PRIMARY KEY REFERENCES sessions(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK(kind IN ('transcribe','route','start')),
 request TEXT NOT NULL,
 audio_id TEXT NOT NULL DEFAULT '',
 audio_type TEXT NOT NULL DEFAULT '',
 peaks TEXT NOT NULL DEFAULT '[]',
 duration REAL NOT NULL DEFAULT 0,
 error TEXT NOT NULL DEFAULT ''
);
