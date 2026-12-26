-- For having a session bring its pull request up to date, or fix its checks (docs/asking-claude.md).
CREATE TABLE claude_repairs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  number INTEGER NOT NULL,   -- the pull request's
  sha TEXT NOT NULL,         -- its commit
  key TEXT NOT NULL,         -- what was wrong: the commit, and for a conflict that of main
  at INTEGER NOT NULL,
  is_start INTEGER NOT NULL, -- 1 if a session was started for it, 0 if one was there
  problem TEXT,              -- why none could be started
  was_lost INTEGER NOT NULL DEFAULT 0 -- 1 if the session never heard of it
) STRICT;
CREATE INDEX claude_repairs_number ON claude_repairs (number);
ALTER TABLE claude_proposals ADD COLUMN fresh_at INTEGER; -- when it last passed, or a person said what to do: repairs before that don't count
ALTER TABLE claude_proposals ADD COLUMN seen_sha TEXT;    -- its latest commit
ALTER TABLE claude_proposals ADD COLUMN seen_at INTEGER;  -- when we first saw that
ALTER TABLE claude_proposals ADD COLUMN is_draft INTEGER NOT NULL DEFAULT 0;
ALTER TABLE claude_proposals ADD COLUMN look_at INTEGER;   -- when to look at it again, if soon
ALTER TABLE claude_proposals ADD COLUMN look_tries INTEGER NOT NULL DEFAULT 0; -- how often that failed in a row
ALTER TABLE claude_follow_ups ADD COLUMN from_achat INTEGER NOT NULL DEFAULT 0; -- 1 if nobody wrote it but we did
ALTER TABLE claude_runs ADD COLUMN restarted_at INTEGER;  -- when a later session took it over
DROP VIEW claude_requests;
CREATE VIEW claude_requests AS
  SELECT r.id, r.event_id, r.thread_id, r.asker, r.request, r.problem, r.session_url, r.created_at, r.answered_at, r.overdue_at,
    r.look_because, r.key_hash, r.asked_at, r.active_at, r.said_at, r.written_at, r.heard_at, r.stop_at, r.ended_at, r.restarted_at,
    -- For the version before this one, which still runs for a moment.
    r.answer_id, r.answer, r.steps,
    p.is_draft, p.number AS pull_number, CASE p.state WHEN 'open' THEN 'working' WHEN 'merged' THEN 'merged' WHEN 'closed' THEN 'closed' ELSE r.state END AS state
  FROM claude_runs r LEFT JOIN claude_proposals p ON p.number = (SELECT max(number) FROM claude_proposals WHERE run_id = r.id);
