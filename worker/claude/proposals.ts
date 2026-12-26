// The pull requests that we follow in the chat. The table is in worker/migrations/0006_claude_proposals.sql.
import type {Database} from '../database'

const DAY = 24 * 60 * 60 * 1000

export interface Proposal {
  number: number
  /** The request it came from. Null if it didn't start in the chat. */
  run_id: string | null
  state: 'open' | 'merged' | 'closed'
  looked_at: number | null
  /** For one without a request: the latest message about it in the room. */
  message_id: string | null
  /** Why it waits for a ✅ whatever it changes. Finishes the sentence "because …". */
  look_because: string | null
  announced_at: number | null
  overdue_at: number | null
  reported: string | null
  merged_sha: string | null
  merged_at: number | null
  live_at: number | null
  deploy_failed_at: number | null
  /** What was wrong when a session was last told to fix it, and that commit. */
  repair_key: string | null
  repair_sha: string | null
  repair_at: number | null
  /** Since it last passed. */
  repair_tries: number
}

export const connectProposals = (db: Database) => {
  const first = (sql: string, ...values: (string | number | null)[]) => db.prepare(sql).bind(...values).first<Proposal>()
  const all = async <Row>(sql: string, ...values: (string | number)[]) => (await db.prepare(sql).bind(...values).all<Row>()).results
  return {
    byNumber: (number: number) => first('SELECT * FROM claude_proposals WHERE number = ?', number),
    /** Or the one that's there already. */
    begin: async ({number, run_id: run, look_because: because}: Pick<Proposal, 'number' | 'run_id' | 'look_because'>): Promise<Proposal> => (await first(
      "INSERT INTO claude_proposals (number, run_id, state, look_because) VALUES (?, ?, 'open', ?) ON CONFLICT (number) DO UPDATE SET number = number RETURNING *", number, run, because))!,
    /** Does nothing if another message has come up since `old` was read: then `change` is about an old one. */
    update: async (old: Proposal, change: Partial<Omit<Proposal, 'number'>>): Promise<Proposal> => {
      const names = Object.keys(change) as (keyof typeof change)[]
      await db.prepare(`UPDATE claude_proposals SET ${names.map(name => `${name} = ?`).join(', ')} WHERE number = ? AND message_id IS ?`)
        .bind(...names.map(name => change[name]!), old.number, old.message_id).run()
      return {...old, ...change}
    },
    /** False if a session was told of exactly this before. One statement, because several webhooks come at once. */
    beginRepair: async (number: number, key: string, sha: string, now: number): Promise<boolean> => await first(
      'UPDATE claude_proposals SET repair_key = ?1, repair_sha = ?2, repair_at = ?3, repair_tries = repair_tries + 1 WHERE number = ?4 AND repair_key IS NOT ?1 RETURNING *', key, sha, now, number) !== null,
    /** The session didn't get it, so the next look tells one again. */
    repairAgain: (number: number | null) => db.prepare('UPDATE claude_proposals SET repair_key = NULL WHERE number = ?').bind(number).run(),
    /** Makes `message` the one about it, and returns it. */
    movedTo: async (number: number, message: string): Promise<string> => (await first('UPDATE claude_proposals SET message_id = ? WHERE number = ? RETURNING *', message, number))!.message_id!,
    /** Those that we know of among these. */
    among: (numbers: number[]) => all<Proposal>('SELECT * FROM claude_proposals WHERE number IN (SELECT value FROM json_each(?))', JSON.stringify(numbers)),
    /** Merged lately, and not known to be live. */
    onTheirWay: async (now: number) => (await all<{number: number}>('SELECT number FROM claude_proposals WHERE merged_at > ? AND live_at IS NULL ORDER BY merged_at LIMIT 5', now - 7 * DAY)).map(({number}) => number),
  }
}
export type Proposals = ReturnType<typeof connectProposals>
