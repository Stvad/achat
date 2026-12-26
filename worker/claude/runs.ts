// The requests and what became of them. The tables are in worker/migrations/0002_claude.sql.
import type {Database} from '../database'

const DAY = 24 * 60 * 60 * 1000

export interface Run {
  id: string
  event_id: string
  thread_id: string
  asker: string
  request: string
  state: 'starting' | 'working' | 'failed' | 'merged' | 'closed'
  problem: string | null
  session_url: string | null
  pull_number: number | null
  created_at: number
  answered_at: number | null
  announced_at: number | null
  overdue_at: number | null
}
export type Outcome = 'passed' | 'failed' | 'conflict'
export interface Report {
  event_id: string
  run_id: string
  sha: string
  outcome: Outcome
}

const newId = () => Array.from(crypto.getRandomValues(new Uint8Array(6)), byte => byte.toString(16).padStart(2, '0')).join('')

export const connectRuns = (db: Database) => {
  const byEvent = (eventId: string) => db.prepare('SELECT * FROM claude_runs WHERE event_id = ?').bind(eventId).first<Run>()
  const byId = (id: string) => db.prepare('SELECT * FROM claude_runs WHERE id = ?').bind(id).first<Run>()

  return {
    byEvent,
    byId,
    byPull: (number: number) => db.prepare('SELECT * FROM claude_runs WHERE pull_number = ?').bind(number).first<Run>(),
    inThread: async (thread: string) =>
      (await db.prepare('SELECT * FROM claude_runs WHERE thread_id = ? ORDER BY created_at').bind(thread).all<Run>()).results,
    /** Those that may still need something: an answer, a pull request, or a result. */
    open: async (now: number) => (await db.prepare(
      "SELECT * FROM claude_runs WHERE answered_at IS NULL OR (state IN ('starting', 'working') AND (pull_number IS NOT NULL OR created_at > ?))",
    ).bind(now - 7 * DAY).all<Run>()).results,

    /** Null if that message already has a run, or its author has no requests left today. One statement,
     *  so two pushes for one message can't both get a run, nor two messages the last place. */
    claim: (run: Pick<Run, 'event_id' | 'thread_id' | 'asker' | 'request'>, dailyLimit: number, now: number) => db.prepare(`
      INSERT INTO claude_runs (id, event_id, thread_id, asker, request, state, created_at)
      SELECT ?1, ?2, ?3, ?4, ?5, 'starting', ?6
      WHERE (SELECT COUNT(*) FROM claude_runs WHERE asker = ?4 AND created_at > ?7 AND state != 'failed') < ?8
      ON CONFLICT (event_id) DO NOTHING RETURNING *
    `).bind(newId(), run.event_id, run.thread_id, run.asker, run.request, now, now - DAY, dailyLimit).first<Run>(),

    update: async (run: Run, change: Partial<Omit<Run, 'id'>>): Promise<Run> => {
      const names = Object.keys(change) as (keyof typeof change)[]
      await db.prepare(`UPDATE claude_runs SET ${names.map(name => `${name} = ?`).join(', ')} WHERE id = ?`)
        .bind(...names.map(name => change[name]!), run.id).run()
      return {...run, ...change}
    },

    report: (eventId: string) => db.prepare('SELECT * FROM claude_reports WHERE event_id = ?').bind(eventId).first<Report>(),
    hasReport: async (run: Run, sha: string, outcome: Outcome) =>
      await db.prepare('SELECT 1 AS found FROM claude_reports WHERE run_id = ? AND sha = ? AND outcome = ?').bind(run.id, sha, outcome).first() !== null,
    addReport: async ({event_id: eventId, run_id: runId, sha, outcome}: Report) => {
      await db.prepare('INSERT INTO claude_reports (event_id, run_id, sha, outcome) VALUES (?, ?, ?, ?) ON CONFLICT DO NOTHING')
        .bind(eventId, runId, sha, outcome).run()
    },
  }
}
export type Runs = ReturnType<typeof connectRuns>
