// The requests and what became of them. The tables are in worker/migrations/000*_claude*.sql.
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
  reported: string | null
  /** Why it waits for a ✅ whatever it changes. Finishes the sentence "because …". */
  look_because: string | null
  merged_sha: string | null
  merged_at: number | null
  live_at: number | null
  deploy_failed_at: number | null
}
// The first 12 digits of a UUID are random.
const newId = () => crypto.randomUUID().replace('-', '').slice(0, 12)

/** The reason to wait that spreads: a session that got somebody else's words can reach every branch. */
export const OTHERS_WORDS = 'the request brings in somebody else’s words'

export const connectRuns = (db: Database) => {
  const byEvent = (eventId: string) => db.prepare('SELECT * FROM claude_runs WHERE event_id = ?').bind(eventId).first<Run>()
  const byId = (id: string) => db.prepare('SELECT * FROM claude_runs WHERE id = ?').bind(id).first<Run>()

  return {
    byEvent,
    byId,
    byPull: (number: number) => db.prepare('SELECT * FROM claude_runs WHERE pull_number = ?').bind(number).first<Run>(),
    inThread: async (thread: string) =>
      (await db.prepare('SELECT * FROM claude_runs WHERE thread_id = ? ORDER BY created_at').bind(thread).all<Run>()).results,
    /** Those that may still need something: an answer, a pull request, a result, or to go live. A closed one can be
     *  reopened or replaced. */
    open: async (now: number) => (await db.prepare(
      "SELECT * FROM claude_runs WHERE answered_at IS NULL OR (state = 'working' AND pull_number IS NOT NULL) OR (live_at IS NULL AND max(created_at, coalesce(merged_at, 0)) > ?)",
    ).bind(now - 7 * DAY).all<Run>()).results,

    /** Whether another request with somebody else's words is being worked on, or was today. */
    othersWordsAbout: async ({id}: Run, now: number) => await db
      .prepare("SELECT 1 AS found FROM claude_runs WHERE look_because = ? AND id != ? AND (state IN ('starting', 'working') OR created_at > ?)")
      .bind(OTHERS_WORDS, id, now - DAY).first() !== null,

    /** Null if that message already has a run, or its author has no requests left today. One statement,
     *  so two pushes for one message can't both get a run, nor two messages the last place. */
    claim: (run: Pick<Run, 'event_id' | 'thread_id' | 'asker' | 'request' | 'look_because'>, dailyLimit: number, now: number) => db.prepare(`
      INSERT INTO claude_runs (id, event_id, thread_id, asker, request, state, created_at, look_because)
      SELECT ?1, ?2, ?3, ?4, ?5, 'starting', ?6, ?9
      WHERE (SELECT COUNT(*) FROM claude_runs WHERE asker = ?4 AND created_at > ?7 AND state != 'failed') < ?8
      ON CONFLICT (event_id) DO NOTHING RETURNING *
    `).bind(newId(), run.event_id, run.thread_id, run.asker, run.request, now, now - DAY, dailyLimit, run.look_because).first<Run>(),

    update: async (run: Run, change: Partial<Omit<Run, 'id'>>): Promise<Run> => {
      const names = Object.keys(change) as (keyof typeof change)[]
      await db.prepare(`UPDATE claude_runs SET ${names.map(name => `${name} = ?`).join(', ')} WHERE id = ?`)
        .bind(...names.map(name => change[name]!), run.id).run()
      return {...run, ...change}
    },
  }
}
export type Runs = ReturnType<typeof connectRuns>
