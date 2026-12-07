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

CREATE TABLE IF NOT EXISTS article_draft (
  owner INTEGER NOT NULL, slug TEXT NOT NULL, data TEXT NOT NULL,
  revision INTEGER NOT NULL, modified INTEGER NOT NULL, base_sha TEXT,
  busy_until INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(owner,slug)
);
