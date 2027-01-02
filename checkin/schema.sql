-- One dedicated database per event. Rehearsals use a different database.
CREATE TABLE event (
  day TEXT PRIMARY KEY CHECK (day = '2027-01-10'),
  revision INTEGER NOT NULL DEFAULT 0,
  operation TEXT,
  rehearsal INTEGER NOT NULL DEFAULT 0 CHECK (rehearsal IN (0, 1))
);
INSERT INTO event(day) VALUES ('2027-01-10');

-- Never visible to the desk until the original ciphertext digest is confirmed.
CREATE TABLE pending (
  digest TEXT PRIMARY KEY,
  id TEXT NOT NULL,
  person TEXT NOT NULL,
  hint TEXT NOT NULL,
  created INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX pending_guest ON pending(id);

CREATE TABLE guests (
  id TEXT PRIMARY KEY,
  person TEXT NOT NULL,
  hint TEXT NOT NULL,
  version INTEGER NOT NULL DEFAULT 0,
  name TEXT,
  label TEXT UNIQUE,
  withdrawn INTEGER NOT NULL DEFAULT 0 CHECK (withdrawn IN (0, 1)),
  CHECK ((name IS NULL) = (label IS NULL))
);

CREATE TRIGGER guest_changed AFTER UPDATE ON guests BEGIN
  UPDATE event SET revision = revision + 1;
END;
CREATE TRIGGER guest_deleted AFTER DELETE ON guests BEGIN
  UPDATE event SET revision = revision + 1;
END;

-- Freeze names as announced. A later revocation cannot undo a win.
CREATE TABLE winners (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  label TEXT NOT NULL UNIQUE,
  round INTEGER NOT NULL,
  prize TEXT NOT NULL,
  position INTEGER NOT NULL,
  request_id TEXT NOT NULL,
  UNIQUE (round, position),
  UNIQUE (request_id, position)
);
