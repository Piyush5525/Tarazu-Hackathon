-- Tarazu relay: only what is needed to route and hold sealed messages. No names, phone numbers, items or amounts are ever sent here.
CREATE TABLE rooms (
  id TEXT PRIMARY KEY,              -- derived from the owner phone's public key
  owner TEXT NOT NULL,
  created_at INTEGER NOT NULL
) WITHOUT ROWID;

CREATE TABLE devices (
  room TEXT NOT NULL,
  pub TEXT NOT NULL,                -- the phone's public key is its address
  role TEXT NOT NULL CHECK (role IN ('owner', 'helper')),
  status TEXT NOT NULL CHECK (status IN ('pending', 'active', 'revoked')),
  created_at INTEGER NOT NULL,
  seen_at INTEGER NOT NULL,         -- refreshed at most once an hour
  PRIMARY KEY (room, pub)
) WITHOUT ROWID;

CREATE TABLE invites (
  lookup TEXT PRIMARY KEY,          -- the public part of an invitation; the secret part never reaches the relay
  room TEXT NOT NULL,
  expires_at INTEGER NOT NULL,
  uses INTEGER NOT NULL DEFAULT 0
) WITHOUT ROWID;

CREATE TABLE mail (
  seq INTEGER PRIMARY KEY,
  room TEXT NOT NULL,
  id TEXT NOT NULL,
  sender TEXT NOT NULL,
  recipient TEXT NOT NULL,
  body TEXT NOT NULL,               -- sealed for the recipient; emptied once the recipient confirms it is stored
  sig TEXT NOT NULL,                -- the sender's signature; kept so a repeated id with other content is noticed
  at INTEGER NOT NULL,
  taken_at INTEGER
);
CREATE UNIQUE INDEX mail_id ON mail (room, id);
CREATE INDEX mail_waiting ON mail (room, recipient, seq) WHERE taken_at IS NULL;
