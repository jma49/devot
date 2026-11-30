-- Tokens and device credentials are stored as SHA-256 hashes; articles only as sealed ciphertext.
CREATE TABLE grants (device TEXT PRIMARY KEY, access TEXT UNIQUE, refresh TEXT UNIQUE, expires INTEGER NOT NULL, until INTEGER NOT NULL, seal TEXT NOT NULL) STRICT;
CREATE TABLE used_refresh (token TEXT PRIMARY KEY, device TEXT NOT NULL REFERENCES grants(device) ON DELETE CASCADE, until INTEGER NOT NULL) STRICT;
CREATE TABLE inbox (job TEXT PRIMARY KEY, device TEXT NOT NULL REFERENCES grants(device) ON DELETE CASCADE, marker TEXT NOT NULL, sealed TEXT NOT NULL, until INTEGER NOT NULL, UNIQUE (device, marker)) STRICT;
-- One row per step of a pairing in progress: requested, approved, then code.
CREATE TABLE pending (key TEXT PRIMARY KEY, phase TEXT NOT NULL, device TEXT, entry TEXT NOT NULL, deadline INTEGER NOT NULL) STRICT;
CREATE INDEX pending_device ON pending (device);
