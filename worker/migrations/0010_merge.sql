-- For merging with a passkey (merge/). Only the owner's devices are in here.
CREATE TABLE merge_passkeys (
  id TEXT PRIMARY KEY,     -- as the device names it
  key TEXT NOT NULL,       -- the public one
  name TEXT NOT NULL,      -- what kind of device made it
  added_at INTEGER NOT NULL
) STRICT;
-- Each lets one passkey be added. The code itself is only in the link.
CREATE TABLE merge_invitations (hash TEXT PRIMARY KEY, until INTEGER NOT NULL) STRICT;
-- Challenges that were answered, for as long as they would still count.
CREATE TABLE merge_used (once TEXT PRIMARY KEY, until INTEGER NOT NULL) STRICT;
-- Marks our challenges. Without a device's signature it's good for nothing, so it needn't be a secret of the Worker.
CREATE TABLE merge_secret (secret TEXT NOT NULL) STRICT;
INSERT INTO merge_secret VALUES (hex(randomblob(32)));
ALTER TABLE claude_proposals ADD COLUMN found TEXT;     -- what the last look found that somebody could merge, as JSON: `Found` in found.ts
ALTER TABLE claude_proposals ADD COLUMN signed_by TEXT; -- the device whose signature merges it …
ALTER TABLE claude_proposals ADD COLUMN signed_sha TEXT; -- … and the commit it signed
