
CREATE TABLE IF NOT EXISTS shipsite_events (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  path TEXT,
  props TEXT,
  occurred_at TEXT NOT NULL,
  sid TEXT
);

CREATE INDEX IF NOT EXISTS idx_shipsite_events_name_time ON shipsite_events (name, occurred_at);
CREATE INDEX IF NOT EXISTS idx_shipsite_events_sid ON shipsite_events (sid);
CREATE INDEX IF NOT EXISTS idx_shipsite_events_time ON shipsite_events (occurred_at);
