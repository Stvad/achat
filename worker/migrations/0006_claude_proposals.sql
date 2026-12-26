-- Pull requests that Claude follows in the group chat. Until now, what became of one was kept with the
-- request it came from. The columns for that in claude_runs (pull_number, announced_at, reported,
-- merged_sha, merged_at, live_at, deploy_failed_at) are no longer used. They stay for the version
-- before this one, which still runs for a moment after this.
CREATE TABLE claude_proposals (
  number INTEGER PRIMARY KEY,  -- the pull request's
  run_id TEXT,                 -- the request it came from, if it did
  state TEXT NOT NULL CHECK (state IN ('open', 'merged', 'closed')),
  looked_at INTEGER,
  message_id TEXT,             -- for one without a request: the latest message in the room about it
  look_because TEXT,           -- why it waits for a ✅ whatever it changes; finishes "because …"
  announced_at INTEGER,        -- said that it's there and its checks are running
  overdue_at INTEGER,          -- said that they take too long
  reported TEXT,               -- what the last result was about, and its outcome
  merged_sha TEXT,
  merged_at INTEGER,
  live_at INTEGER,
  deploy_failed_at INTEGER     -- said that it isn't live, though it should be
) STRICT;
CREATE INDEX claude_proposals_run ON claude_proposals (run_id);
INSERT INTO claude_proposals (number, run_id, state, announced_at, overdue_at, reported, merged_sha, merged_at, live_at, deploy_failed_at)
  SELECT pull_number, id, CASE state WHEN 'merged' THEN 'merged' WHEN 'closed' THEN 'closed' ELSE 'open' END,
    announced_at, overdue_at, reported, merged_sha, merged_at, live_at, deploy_failed_at
  FROM claude_runs WHERE pull_number IS NOT NULL;
-- Requests with what became of them: that of the latest pull request, if there is one. Kept in one
-- place only, because one of two writes can fail.
CREATE VIEW claude_requests AS
  SELECT r.id, r.event_id, r.thread_id, r.asker, r.request, r.problem, r.session_url, r.created_at, r.answered_at, r.overdue_at,
    r.look_because, r.key_hash, r.answer_id, r.answer, r.steps, r.asked_at, r.active_at, r.said_at, r.written_at, r.heard_at, r.stop_at, r.ended_at,
    p.number AS pull_number, CASE p.state WHEN 'open' THEN 'working' WHEN 'merged' THEN 'merged' WHEN 'closed' THEN 'closed' ELSE r.state END AS state
  FROM claude_runs r LEFT JOIN claude_proposals p ON p.number = (SELECT max(number) FROM claude_proposals WHERE run_id = r.id);
