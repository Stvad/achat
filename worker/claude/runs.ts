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
  key_hash: string | null
  answer_id: string | null
  answer: string | null
  /** JSON, a list of texts. */
  steps: string
  heard_at: number | null
  stop_at: number | null
  ended_at: number | null
}
/** Something written in the thread for the session that is at work there. */
interface FollowUp {
  id: number
  event_id: string
  sender: string
  text: string
  /** JSON, a list of texts. */
  refers_to: string
}
// The first 12 digits of a UUID are random.
const newId = () => crypto.randomUUID().replace('-', '').slice(0, 12)

/** The reason to wait that spreads: a session that got somebody else's words can reach every branch. */
export const OTHERS_WORDS = 'the request brings in somebody else’s words'

export const connectRuns = (db: Database) => {
  const byEvent = (eventId: string) => db.prepare('SELECT * FROM claude_runs WHERE event_id = ?').bind(eventId).first<Run>()
  const byId = (id: string) => db.prepare('SELECT * FROM claude_runs WHERE id = ?').bind(id).first<Run>()

  const first = <Row>(sql: string, ...values: (string | number | null)[]) => db.prepare(sql).bind(...values).first<Row>()
  const all = async <Row>(sql: string, ...values: (string | number | null)[]) => (await db.prepare(sql).bind(...values).all<Row>()).results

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

    byKey: (hash: string) => first<Run>('SELECT * FROM claude_runs WHERE key_hash = ?', hash),
    heard: (run: Run, now: number) => db.prepare('UPDATE claude_runs SET heard_at = ?, ended_at = NULL WHERE id = ?').bind(now, run.id).run(),
    addStep: async (run: Run, step: string): Promise<Run> =>
      await first<Run>("UPDATE claude_runs SET steps = json_insert(steps, '$[#]', ?) WHERE id = ? RETURNING *", step, run.id) ?? run,
    hasFollowUp: async (eventId: string) => await first('SELECT 1 AS found FROM claude_follow_ups WHERE event_id = ?', eventId) !== null,
    /** False if the session ended a moment ago. One statement, and so is `end`: what's written while
     *  a session is leaving either reaches it, or is known not to. */
    addFollowUp: async (run: Run, {event_id: event, sender, text, refers_to: others}: Omit<FollowUp, 'id'>, now: number): Promise<boolean> => await first(`
      INSERT INTO claude_follow_ups (run_id, event_id, sender, text, refers_to, created_at)
      SELECT ?1, ?2, ?3, ?4, ?5, ?6 WHERE EXISTS (SELECT 1 FROM claude_runs WHERE id = ?1 AND ended_at IS NULL)
      ON CONFLICT (event_id) DO UPDATE SET run_id = run_id RETURNING id
    `, run.id, event, sender, text, others, now) !== null,
    waiting: (run: Run) => all<FollowUp>('SELECT * FROM claude_follow_ups WHERE run_id = ? AND taken_at IS NULL AND lost_at IS NULL ORDER BY id', run.id),
    /** The session has all up to `seen`. Returns those that are news. */
    taken: (run: Run, seen: number, now: number) => all<FollowUp>(
      'UPDATE claude_follow_ups SET taken_at = ? WHERE run_id = ? AND id <= ? AND taken_at IS NULL AND lost_at IS NULL RETURNING *', now, run.id, seen),
    /** False if there's something the session hasn't got yet, so that it stays. */
    end: async (run: Run, now: number): Promise<boolean> => await first(`
      UPDATE claude_runs SET ended_at = ?1 WHERE id = ?2
      AND NOT EXISTS (SELECT 1 FROM claude_follow_ups WHERE run_id = ?2 AND taken_at IS NULL AND lost_at IS NULL) RETURNING id
    `, now, run.id) !== null,
    askToStop: async (run: Run, now: number): Promise<void> => {
      await db.prepare('UPDATE claude_runs SET stop_at = ? WHERE id = ?').bind(now, run.id).run()
      // Said before the stop, and overtaken by it.
      await db.prepare('UPDATE claude_follow_ups SET lost_at = ? WHERE run_id = ? AND taken_at IS NULL').bind(now, run.id).run()
    },
    /** True once after somebody asked for it. */
    takeStop: async (run: Run, now: number): Promise<boolean> =>
      await first('UPDATE claude_runs SET stop_at = NULL, ended_at = ? WHERE id = ? AND stop_at IS NOT NULL RETURNING id', now, run.id) !== null,
    /** Follow-ups for sessions that haven't called since `since`. */
    lost: (since: number) => all<FollowUp & {thread_id: string}>(`
      SELECT f.*, r.thread_id FROM claude_follow_ups f JOIN claude_runs r ON r.id = f.run_id
      WHERE f.taken_at IS NULL AND f.lost_at IS NULL AND f.created_at < ?1 AND max(r.created_at, coalesce(r.heard_at, 0)) < ?1 ORDER BY f.id
    `, since),
    giveUp: (id: number, now: number) => db.prepare('UPDATE claude_follow_ups SET lost_at = ? WHERE id = ?').bind(now, id).run(),
  }
}
export type Runs = ReturnType<typeof connectRuns>
