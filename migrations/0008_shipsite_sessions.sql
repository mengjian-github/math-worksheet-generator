-- Standard Shipsite session table. The auth module (lib/shipsite-auth.mjs)
-- creates this too with IF NOT EXISTS; declaring it here keeps an offline test
-- harness and a fresh D1 in step with what the Worker writes.
CREATE TABLE IF NOT EXISTS shipsite_sessions (
  id TEXT PRIMARY KEY,
  token_hash TEXT NOT NULL UNIQUE,
  user_sub TEXT NOT NULL,
  user_email TEXT,
  user_name TEXT,
  user_picture TEXT,
  expires_at TEXT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_shipsite_sessions_expires ON shipsite_sessions (expires_at);
