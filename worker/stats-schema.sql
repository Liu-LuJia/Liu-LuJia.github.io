-- V3.4: additive only. No URLs, IP addresses or user agents in the replay window.
CREATE TABLE IF NOT EXISTS stats_gate (
  event TEXT PRIMARY KEY, ticket TEXT NOT NULL, visitor TEXT NOT NULL, ts INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS stats_gate_ts ON stats_gate(ts);
CREATE INDEX IF NOT EXISTS stats_gate_visitor ON stats_gate(visitor,ts);
CREATE TABLE IF NOT EXISTS stats_unique (
  visitor TEXT PRIMARY KEY
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS stats_days (
  day TEXT NOT NULL, visitor TEXT NOT NULL, PRIMARY KEY(day,visitor)
) WITHOUT ROWID;
CREATE TABLE IF NOT EXISTS stats_counts (
  day TEXT NOT NULL, kind TEXT NOT NULL, label TEXT NOT NULL, n INTEGER NOT NULL,
  PRIMARY KEY(kind,day,label)
) WITHOUT ROWID;
