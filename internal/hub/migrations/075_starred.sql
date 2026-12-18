-- A starred chat is kept aside in the sidebar to come back to, apart from Active and Stale.
ALTER TABLE sessions ADD COLUMN starred INTEGER NOT NULL DEFAULT 0;
