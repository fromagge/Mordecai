-- What each memory generation call last read: a fingerprint of the chat analyses of the project
-- (workstream_id '') or of one workstream, so unchanged ones aren't sent to the model again.
CREATE TABLE memory_targets (
 project_id TEXT NOT NULL,
 workstream_id TEXT NOT NULL,
 fingerprint TEXT NOT NULL,
 PRIMARY KEY(project_id, workstream_id)
);
