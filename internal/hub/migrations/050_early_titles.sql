-- Which early-title pass has run for a chat: 0 none, 1 after the 3rd user message, 2 after the 10th.
ALTER TABLE sessions ADD COLUMN early_title_pass INTEGER NOT NULL DEFAULT 0;
