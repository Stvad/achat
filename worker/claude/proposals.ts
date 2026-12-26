// The pull requests that we follow in the chat. The table is in worker/migrations/0006_claude_proposals.sql.
import type {Database} from '../database'

const DAY = 24 * 60 * 60 * 1000

export interface Proposal {
  number: number
  /** The request it came from. Null if it didn't start in the chat. */
  run_id: string | null
  state: 'open' | 'merged' | 'closed'
  created_at: number
  looked_at: number | null
  /** For one without a request: the latest message about it in the room. */
  message_id: string | null
  /** 1 if that message still counts, and waits for somebody to act. */
  asks_for_look: number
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
  const byNumber = (number: number) => db.prepare('SELECT * FROM claude_proposals WHERE number = ?').bind(number).first<Proposal>()
  return {
    byNumber,
    /** The one without a request that a message in the room is about. */
    byMessage: (id: string) => db.prepare('SELECT * FROM claude_proposals WHERE message_id = ?').bind(id).first<Proposal>(),
    /** Or the one that's there already. */
    begin: async ({number, run_id: run, look_because: because}: Pick<Proposal, 'number' | 'run_id' | 'look_because'>, now: number): Promise<Proposal> => {
      await db.prepare("INSERT INTO claude_proposals (number, run_id, state, created_at, look_because) VALUES (?, ?, 'open', ?, ?) ON CONFLICT (number) DO NOTHING")
        .bind(number, run, now, because).run()
      return (await byNumber(number))!
    },
    update: async (old: Proposal, change: Partial<Omit<Proposal, 'number'>>): Promise<Proposal> => {
      const names = Object.keys(change) as (keyof typeof change)[]
      await db.prepare(`UPDATE claude_proposals SET ${names.map(name => `${name} = ?`).join(', ')} WHERE number = ?`)
        .bind(...names.map(name => change[name]!), old.number).run()
      return {...old, ...change}
    },
    /** Merged lately, and not known to be live. */
    onTheirWay: async (now: number) => (await db.prepare('SELECT * FROM claude_proposals WHERE merged_at > ? AND live_at IS NULL').bind(now - 7 * DAY).all<Proposal>()).results,
  }
}
export type Proposals = ReturnType<typeof connectProposals>
