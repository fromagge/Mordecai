CREATE TABLE market_searches (
  search TEXT PRIMARY KEY,
  at INTEGER NOT NULL
);
CREATE TABLE market_seen (
  search TEXT NOT NULL,
  url TEXT NOT NULL,
  title TEXT NOT NULL,
  price TEXT NOT NULL,
  currency TEXT NOT NULL,
  first_seen INTEGER NOT NULL,
  last_seen INTEGER NOT NULL,
  PRIMARY KEY (search, url)
);
CREATE INDEX market_seen_last ON market_seen(last_seen);
