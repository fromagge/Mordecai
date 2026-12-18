ALTER TABLE board_notes ADD COLUMN expires_at TEXT NOT NULL DEFAULT '';
CREATE INDEX board_expiry ON board_notes(expires_at) WHERE expires_at<>'';
