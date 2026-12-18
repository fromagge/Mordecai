-- What each job did, so the dashboard can price it as a cloud call, and what the card drew while
-- a model was loaded. audio_ms is the length of the audio a transcribe job heard; in_tokens and
-- out_tokens are what a routing job read and wrote. energy_mj is the millijoules the card drew
-- above its idle power while the session was loaded (0 when the card has no power sensor).
ALTER TABLE gpu_jobs ADD COLUMN audio_ms INTEGER NOT NULL DEFAULT 0;
ALTER TABLE gpu_jobs ADD COLUMN in_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE gpu_jobs ADD COLUMN out_tokens INTEGER NOT NULL DEFAULT 0;
ALTER TABLE gpu_sessions ADD COLUMN energy_mj INTEGER NOT NULL DEFAULT 0;
