ALTER TABLE sessions ADD COLUMN tui_stop_seq INTEGER NOT NULL DEFAULT 0;
DELETE FROM terminals WHERE status='exited';
