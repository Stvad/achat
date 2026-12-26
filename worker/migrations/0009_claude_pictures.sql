-- Pictures that came with what was written for a session (docs/asking-claude.md). Only where they are:
-- the homeserver keeps them.
CREATE TABLE claude_pictures (
  id INTEGER PRIMARY KEY AUTOINCREMENT, -- what a session asks for it by
  thread_id TEXT NOT NULL, -- whose sessions may have it
  event_id TEXT NOT NULL,  -- the message that brought it: its own, or one that answers it
  url TEXT NOT NULL,       -- mxc://…
  UNIQUE (event_id, url)
) STRICT;
CREATE INDEX claude_pictures_thread ON claude_pictures (thread_id);
