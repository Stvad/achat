-- An answer to the last question of a session that has ended starts another one, without @Claude.
ALTER TABLE claude_runs ADD COLUMN question TEXT; -- the last words of the session before, which this request answers
-- 1 for what a session said about something that it had to put right: nobody was notified of that.
ALTER TABLE claude_said ADD COLUMN in_passing INTEGER NOT NULL DEFAULT 0;
DROP VIEW claude_requests;
CREATE VIEW claude_requests AS
  SELECT r.id, r.event_id, r.thread_id, r.asker, r.request, r.question, r.problem, r.session_url, r.created_at, r.answered_at, r.overdue_at,
    r.look_because, r.key_hash, r.asked_at, r.active_at, r.said_at, r.written_at, r.heard_at, r.stop_at, r.ended_at, r.restarted_at,
    p.is_draft, p.number AS pull_number, CASE p.state WHEN 'open' THEN 'working' WHEN 'merged' THEN 'merged' WHEN 'closed' THEN 'closed' ELSE r.state END AS state
  FROM claude_runs r LEFT JOIN claude_proposals p ON p.number = (SELECT max(number) FROM claude_proposals WHERE run_id = r.id);
