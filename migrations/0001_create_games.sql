-- Same table server/db.ts creates for local development.
CREATE TABLE IF NOT EXISTS games (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  started_at INTEGER NOT NULL,
  ended_at   INTEGER,
  won        INTEGER,
  move_count INTEGER
);
