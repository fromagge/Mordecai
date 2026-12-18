-- GPU use of the local models. One row per load session (the model answered its health check
-- until it was unloaded) and one row per job it ran. Times are unix milliseconds; days are cut at
-- the session's loaded_at. vram_bytes is the card's used memory after the load minus the baseline
-- measured while nothing was loaded (0 when the card could not be read).
CREATE TABLE gpu_sessions (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 model TEXT NOT NULL,
 loaded_at INTEGER NOT NULL,
 unloaded_at INTEGER NOT NULL,
 load_ms INTEGER NOT NULL DEFAULT 0,
 busy_ms INTEGER NOT NULL DEFAULT 0,
 jobs INTEGER NOT NULL DEFAULT 0,
 vram_bytes INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX gpu_sessions_loaded ON gpu_sessions(loaded_at);

CREATE TABLE gpu_jobs (
 id INTEGER PRIMARY KEY AUTOINCREMENT,
 at INTEGER NOT NULL,
 kind TEXT NOT NULL,
 model TEXT NOT NULL,
 wait_ms INTEGER NOT NULL DEFAULT 0,
 run_ms INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX gpu_jobs_at ON gpu_jobs(at);
