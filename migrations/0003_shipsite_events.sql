-- shipsite_events moves to the events contract shape: id "evt_" + 16 hex
-- (TEXT primary key), occurred_at, sid. The earlier template table (INTEGER
-- autoincrement id, created_at) is renamed, not dropped, so the migration
-- stays additive and any rows in it survive.
ALTER TABLE shipsite_events RENAME TO shipsite_events_legacy_integer_id;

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
