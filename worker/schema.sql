CREATE TABLE IF NOT EXISTS oauth_attempt (
  state_hash TEXT PRIMARY KEY, browser_hash TEXT NOT NULL, verifier TEXT NOT NULL,
  display_id TEXT NOT NULL, expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS oauth_expiry ON oauth_attempt(expires);
CREATE TABLE IF NOT EXISTS author_session (
  cookie_hash TEXT PRIMARY KEY, owner_id INTEGER NOT NULL, display_id TEXT NOT NULL UNIQUE,
  expires INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS session_expiry ON author_session(expires);
