-- Encrypted backups, in a database of their own so that they can never fill up the post box. Everything in `body` is locked with a key made
-- from the owner's recovery code. That code, and the key, never reach Cloudflare.
CREATE TABLE parts (
  room TEXT NOT NULL,
  id TEXT NOT NULL,                 -- hash of the locked content: a repeated upload is recognised, a damaged one is noticed
  body TEXT NOT NULL,
  bytes INTEGER NOT NULL,
  at INTEGER NOT NULL,
  PRIMARY KEY (room, id)
) WITHOUT ROWID;
CREATE TABLE versions (
  room TEXT NOT NULL,
  version INTEGER NOT NULL,
  claim TEXT NOT NULL,              -- which recovery code opens it
  hash TEXT NOT NULL,
  parts TEXT NOT NULL,              -- ids of its parts, as a JSON list
  body TEXT NOT NULL,               -- the locked table of contents
  bytes INTEGER NOT NULL,           -- of everything this version needs
  at INTEGER NOT NULL,
  PRIMARY KEY (room, version)
) WITHOUT ROWID;
