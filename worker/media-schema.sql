CREATE TABLE IF NOT EXISTS author_media (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL, size INTEGER NOT NULL,
  created INTEGER NOT NULL, removed INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX IF NOT EXISTS author_media_library ON author_media(removed,created DESC,id);
