-- Compress: replace a chat and all its sub-chats with one fresh chat carrying a brief.
-- '' (none), queued (waits for every chat in the tree to be idle), asked (the chat is writing
-- the brief), done (the replacement exists; the tree is deleted when the chat's turn ends).
ALTER TABLE sessions ADD COLUMN compress_state TEXT NOT NULL DEFAULT '';
-- The replacement chat's id once the brief is in.
ALTER TABLE sessions ADD COLUMN compress_into TEXT NOT NULL DEFAULT '';
