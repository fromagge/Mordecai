-- How a chat started from its parent: 'handoff' (continued in a fresh chat) or 'task' (one task
-- of a split plan).
ALTER TABLE sessions ADD COLUMN spawn TEXT NOT NULL DEFAULT '';
-- Task chats this task waits for (JSON array of session ids).
ALTER TABLE sessions ADD COLUMN depends_on TEXT NOT NULL DEFAULT '[]';
-- A task's progress: queued, working, done, blocked, continued (handed off to a fresh chat).
ALTER TABLE sessions ADD COLUMN task_state TEXT NOT NULL DEFAULT '';
-- The first message a queued task starts with.
ALTER TABLE sessions ADD COLUMN task_brief TEXT NOT NULL DEFAULT '';
-- The short note a task sends back with the report tool.
ALTER TABLE sessions ADD COLUMN task_report TEXT NOT NULL DEFAULT '';
-- A planning chat's split: '' (none), running, reported (woken with every task's report).
ALTER TABLE sessions ADD COLUMN plan_state TEXT NOT NULL DEFAULT '';
-- Every token the chat used (input, cache read, cache creation, output), counted once per call.
ALTER TABLE sessions ADD COLUMN tokens_total INTEGER NOT NULL DEFAULT 0;
ALTER TABLE sessions ADD COLUMN usage_msg_id TEXT NOT NULL DEFAULT '';
-- Context size at the last "long chat: hand off or split" nudge.
ALTER TABLE sessions ADD COLUMN nudged_tokens INTEGER NOT NULL DEFAULT 0;
