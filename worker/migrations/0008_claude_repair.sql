-- For having a session bring its pull request up to date, or fix its checks (docs/asking-claude.md).
ALTER TABLE claude_proposals ADD COLUMN repair_key TEXT;  -- what was wrong when a session was last told: the commit, and that of main
ALTER TABLE claude_proposals ADD COLUMN repair_sha TEXT;  -- the commit alone
ALTER TABLE claude_proposals ADD COLUMN repair_at INTEGER;
ALTER TABLE claude_proposals ADD COLUMN repair_tries INTEGER NOT NULL DEFAULT 0; -- since it last passed
ALTER TABLE claude_follow_ups ADD COLUMN is_ours INTEGER NOT NULL DEFAULT 0; -- 1 if nobody wrote it but we did
ALTER TABLE claude_runs ADD COLUMN restarted_at INTEGER;  -- when a later session took it over
DROP VIEW claude_requests;
CREATE VIEW claude_requests AS
  SELECT r.id, r.event_id, r.thread_id, r.asker, r.request, r.problem, r.session_url, r.created_at, r.answered_at, r.overdue_at,
    r.look_because, r.key_hash, r.asked_at, r.active_at, r.said_at, r.written_at, r.heard_at, r.stop_at, r.ended_at, r.restarted_at,
    -- For the version before this one, which still runs for a moment.
    r.answer_id, r.answer, r.steps,
    p.number AS pull_number, CASE p.state WHEN 'open' THEN 'working' WHEN 'merged' THEN 'merged' WHEN 'closed' THEN 'closed' ELSE r.state END AS state
  FROM claude_runs r LEFT JOIN claude_proposals p ON p.number = (SELECT max(number) FROM claude_proposals WHERE run_id = r.id);
