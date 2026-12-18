-- Skills a node reported in its hello: a JSON array of {name, description, source}.
ALTER TABLE nodes ADD COLUMN skills TEXT NOT NULL DEFAULT '[]';
