-- context_append is the system prompt the hub last sent for this chat; a resumed CLI session
-- reuses it byte for byte so the provider's prompt cache is not invalidated. It is cleared
-- whenever the CLI session is dropped or the system prompt is edited on purpose.
ALTER TABLE sessions ADD COLUMN context_append TEXT NOT NULL DEFAULT '';
ALTER TABLE sessions ADD COLUMN context_injected TEXT NOT NULL DEFAULT '';
-- The latest context size of a Claude chat (input + cache read + cache creation tokens).
ALTER TABLE sessions ADD COLUMN context_tokens INTEGER NOT NULL DEFAULT 0;
-- A chat continued from another one ("Continue in a fresh chat").
ALTER TABLE sessions ADD COLUMN parent_id TEXT NOT NULL DEFAULT '';
