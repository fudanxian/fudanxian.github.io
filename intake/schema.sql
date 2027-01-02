-- ALUMNI_DB only. A single insert commits the archive and optional delivery.
CREATE TABLE registrations (
  id TEXT PRIMARY KEY NOT NULL CHECK (length(id) = 64 AND id NOT GLOB '*[^0-9a-f]*'),
  envelope TEXT NOT NULL CHECK (json_valid(envelope)),
  received INTEGER NOT NULL DEFAULT (unixepoch()),
  desk_packet TEXT CHECK (desk_packet IS NULL OR json_valid(desk_packet)),
  retry_at INTEGER NOT NULL DEFAULT (unixepoch())
);
CREATE INDEX registrations_due ON registrations(retry_at) WHERE desk_packet IS NOT NULL;
