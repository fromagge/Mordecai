-- Research topics get an optional short group name for the list page.
ALTER TABLE research_topics ADD COLUMN category TEXT NOT NULL DEFAULT '';
