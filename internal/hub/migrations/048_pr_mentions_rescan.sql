-- Mentions used to include PR links found in any tool output. Drop them and rescan with the
-- stricter rules on next start.
DELETE FROM session_prs WHERE kind<>'created';
DELETE FROM settings WHERE key='prs_backfilled';
