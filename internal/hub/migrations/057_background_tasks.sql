-- Number of background tasks (run_in_background shells, background subagents) a chat still has
-- running after its turn ended. Set from the CLI's background_tasks_changed events.
ALTER TABLE sessions ADD COLUMN background_tasks INTEGER NOT NULL DEFAULT 0;
