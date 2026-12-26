-- Changes asked for in the friends' group chat (docs/asking-claude.md). Times are milliseconds since 1970.
CREATE TABLE claude_runs (
  id TEXT PRIMARY KEY,           -- also in the branch name, so a pull request can be matched to its request
  event_id TEXT NOT NULL UNIQUE, -- the message that asked; unique, so one message starts one session
  thread_id TEXT NOT NULL,
  asker TEXT NOT NULL,
  request TEXT NOT NULL,
  state TEXT NOT NULL CHECK (state IN ('starting', 'working', 'failed', 'merged', 'closed')),
  problem TEXT,                  -- why it failed, as told to the asker
  session_url TEXT,              -- missing while working: we don't know whether the session started
  pull_number INTEGER UNIQUE,
  created_at INTEGER NOT NULL,
  answered_at INTEGER,
  announced_at INTEGER,          -- said that the pull request is there and its checks are running
  overdue_at INTEGER,            -- said that nothing has come of it for hours
  reported TEXT                  -- the commit and outcome of the last result
) STRICT;
