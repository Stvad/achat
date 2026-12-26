-- Pull requests that Claude follows in the group chat. Until now, what became of one was kept with the
-- request it came from. The columns for that in claude_runs (announced_at, reported, merged_sha,
-- merged_at, live_at, deploy_failed_at) are no longer used. They stay for the version before this
-- one, which still runs for a moment after this.
CREATE TABLE claude_proposals (
  number INTEGER PRIMARY KEY,  -- the pull request's
  run_id TEXT,                 -- the request it came from, if it did
  state TEXT NOT NULL CHECK (state IN ('open', 'merged', 'closed')),
  created_at INTEGER NOT NULL,
  looked_at INTEGER,
  message_id TEXT,             -- for one without a request: the message in the room about it
  asks_for_look INTEGER NOT NULL DEFAULT 0, -- 1 if that message still counts, and waits for somebody
  look_because TEXT,           -- why it waits for a ✅ whatever it changes; finishes "because …"
  announced_at INTEGER,        -- said that it's there and its checks are running
  overdue_at INTEGER,          -- said that they take too long
  reported TEXT,               -- the commit and outcome of the last result
  merged_sha TEXT,
  merged_at INTEGER,
  live_at INTEGER,
  deploy_failed_at INTEGER     -- said that it isn't live, though it should be
) STRICT;
INSERT INTO claude_proposals (number, run_id, state, created_at, announced_at, overdue_at, reported, merged_sha, merged_at, live_at, deploy_failed_at)
  SELECT pull_number, id, CASE state WHEN 'merged' THEN 'merged' WHEN 'closed' THEN 'closed' ELSE 'open' END,
    created_at, announced_at, overdue_at, reported, merged_sha, merged_at, live_at, deploy_failed_at
  FROM claude_runs WHERE pull_number IS NOT NULL;
