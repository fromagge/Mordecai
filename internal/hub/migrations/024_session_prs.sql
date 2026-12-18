CREATE TABLE session_prs (
 session_id TEXT NOT NULL REFERENCES sessions(id) ON DELETE CASCADE,
 url TEXT NOT NULL,
 kind TEXT NOT NULL DEFAULT 'mentioned',
 seq INTEGER NOT NULL DEFAULT 0,
 PRIMARY KEY(session_id, url)
);
