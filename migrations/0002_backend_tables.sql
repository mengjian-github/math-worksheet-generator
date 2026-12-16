-- Backend tables must match backend/api.mjs exactly. 0001 shipped a schema the
-- Worker never used (state_key/purpose vs state_hash, sessions without
-- token_hash, no orders/plans/rate_limits/webhook_events), which made every
-- auth route throw. The preview database holds no user data yet, so the
-- mismatched tables are replaced outright.

DROP TABLE IF EXISTS oauth_states;
DROP TABLE IF EXISTS sessions;
DROP TABLE IF EXISTS users;

CREATE TABLE users (
  id TEXT PRIMARY KEY,
  google_sub TEXT UNIQUE,
  email TEXT,
  display_name TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE oauth_states (
  state_hash TEXT PRIMARY KEY,
  code_verifier TEXT NOT NULL,
  nonce TEXT NOT NULL,
  return_to TEXT,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);

CREATE TABLE sessions (
  token_hash TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  expires_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS sessions_user_id ON sessions (user_id);

CREATE TABLE IF NOT EXISTS orders (
  id TEXT PRIMARY KEY,
  user_id TEXT NOT NULL,
  buyer_token_hash TEXT,
  tier TEXT NOT NULL,
  billing_period TEXT NOT NULL,
  amount_cents INTEGER NOT NULL,
  currency TEXT NOT NULL DEFAULT 'usd',
  status TEXT NOT NULL DEFAULT 'pending',
  provider_session_id TEXT,
  provider_customer_id TEXT,
  provider_subscription_id TEXT,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS orders_user_id ON orders (user_id);
CREATE INDEX IF NOT EXISTS orders_provider_session_id ON orders (provider_session_id);
CREATE INDEX IF NOT EXISTS orders_provider_subscription_id ON orders (provider_subscription_id);

CREATE TABLE IF NOT EXISTS plans (
  id TEXT PRIMARY KEY,
  order_id TEXT,
  user_id TEXT,
  buyer_token_hash TEXT,
  provider_customer_id TEXT,
  provider_subscription_id TEXT,
  tier TEXT NOT NULL,
  billing_period TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'active',
  current_period_end INTEGER,
  updated_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS plans_buyer_token_hash ON plans (buyer_token_hash);
CREATE INDEX IF NOT EXISTS plans_user_id ON plans (user_id);
CREATE INDEX IF NOT EXISTS plans_provider_subscription_id ON plans (provider_subscription_id);

CREATE TABLE IF NOT EXISTS rate_limits (
  route TEXT NOT NULL,
  subject_hash TEXT NOT NULL,
  window_start INTEGER NOT NULL,
  count INTEGER NOT NULL DEFAULT 1,
  expires_at INTEGER NOT NULL,
  PRIMARY KEY (route, subject_hash, window_start)
);

CREATE TABLE IF NOT EXISTS webhook_events (
  event_id TEXT PRIMARY KEY,
  event_type TEXT NOT NULL,
  received_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS shipsite_contact_messages (
  id TEXT PRIMARY KEY,
  email TEXT NOT NULL,
  message TEXT NOT NULL,
  settings TEXT,
  created_at INTEGER NOT NULL
);
