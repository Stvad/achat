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
    /** Makes `message` the one about it, and returns it. */
    movedTo: async (number: number, message: string): Promise<string> => (await first('UPDATE claude_proposals SET message_id = ? WHERE number = ? RETURNING *', message, number))!.message_id!,
    /** What we know of these, and the latest pull request of the request that each came from. */
    among: (numbers: number[]) => all<Pick<Proposal, 'number' | 'state' | 'looked_at'> & {latest: number | null}>(`
      SELECT number, state, looked_at, (SELECT max(number) FROM claude_proposals WHERE run_id = p.run_id) AS latest
      FROM claude_proposals p WHERE number IN (SELECT value FROM json_each(?))
    `, JSON.stringify(numbers)),
    /** Merged lately, and not known to be live. */
    onTheirWay: async (now: number) => (await all<{number: number}>('SELECT number FROM claude_proposals WHERE merged_at > ? AND live_at IS NULL ORDER BY merged_at LIMIT 5', now - 7 * DAY)).map(({number}) => number),
  }
}
export type Proposals = ReturnType<typeof connectProposals>
