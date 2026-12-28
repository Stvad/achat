// Which passkeys count, what was used up, and what is still to be done. The tables are in worker/migrations/0010_merge.sql
// and 0020_merge_goes_on.sql.
import type {Database} from '../worker/database'
import type {Approved, Noted} from './door'
import type {Passkey} from './passkey'

const MINUTE = 60_000
const DAY = 24 * 60 * MINUTE
/** How long an approval is worked on, from when it came. */
export const PATIENCE = 5 * MINUTE
/** How long whoever works on one has it to themselves. Longer than Cloudflare lets a call go on after its answer. */
export const TAKEN = MINUTE
/** How long the page has to show what went wrong before the chat says it. */
export const HEARING = 20_000

/** How long the chat gets to take why an approval came to nothing. For as long as the homeserver knows it if it's said again. */
export const TELLING = DAY

export interface Device extends Passkey {
  name: string
  added_at: number
}
/** Something signed that is still to be done or said. */
export interface Row {
  once: string
  /** JSON. Null if it's not about merging. */
  approved: string | null
  passkey: string | null
  taken_at: number | null
  after_id: string | null
  asked_in: string | null
  ended_at: number | null
  words: string | null
}

/** Always the same text for the same approval, so that it can be looked for. */
const noteOf = ({pull, sha, changes, words}: Approved) => JSON.stringify({pull, sha, changes, words})
const PULL = "json_extract(approved, '$.pull')"
const REMOVAL = 'approved IS NULL AND words IS NOT NULL'
const OPEN = 'approved IS NOT NULL AND ended_at IS NULL'

export const connectStore = (db: Database) => {
  const first = <Row>(sql: string, ...values: (string | number | null)[]) => db.prepare(sql).bind(...values).first<Row>()
  const run = (sql: string, ...values: (string | number | null)[]) => db.prepare(sql).bind(...values).run()
  const device = (id: string) => first<Device>('SELECT * FROM merge_passkeys WHERE id = ?', id)
  return {
    secret: async () => (await first<{secret: string}>('SELECT secret FROM merge_secret'))!.secret,
    device,
    devices: async () => (await db.prepare('SELECT * FROM merge_passkeys ORDER BY added_at, id').all<Device>()).results,
    /** Uses the invitation up. False if it was, is too old, or was taken back. */
    add: async ({id, key, name, added_at: at}: Device, invitation: string) => {
      await db.batch([
        db.prepare('INSERT INTO merge_passkeys (id, key, name, added_at) SELECT ?1, ?2, ?3, ?4 WHERE EXISTS (SELECT 1 FROM merge_invitations WHERE hash = ?5 AND until > ?4)').bind(id, key, name, at, invitation),
        db.prepare('DELETE FROM merge_invitations WHERE hash = ?').bind(invitation),
      ])
      return (await device(id))?.key === key
    },
    /** All invitations go too: it may have made one, to come back. Notes `words` with it, if it was there, and returns that. */
    remove: async (id: string, once: string, words: string, now: number): Promise<Row | null> => {
      await db.batch([
        db.prepare('UPDATE merge_used SET words = ?, ended_at = ? WHERE once = ? AND EXISTS (SELECT 1 FROM merge_passkeys WHERE id = ?)').bind(words, now, once, id),
        db.prepare('DELETE FROM merge_passkeys WHERE id = ?').bind(id), db.prepare('DELETE FROM merge_invitations'),
      ])
      return first<Row>('SELECT * FROM merge_used WHERE once = ? AND words IS NOT NULL', once)
    },
    /** By a device, if it's still in. */
    invite: (hash: string, until: number, by: string) => run('INSERT INTO merge_invitations (hash, until) SELECT ?, ? WHERE EXISTS (SELECT 1 FROM merge_passkeys WHERE id = ?)', hash, until, by),
    isInvited: async (hash: string, now: number) => await first('SELECT 1 FROM merge_invitations WHERE hash = ? AND until > ?', hash, now) !== null,
    /** Null if it was used before. Kept for longer than it counts, because another call may still go by an earlier `now`.
     *  `approval`: noted with it, and taken by whoever calls this. */
    use: async (once: string, until: number, now: number, approval?: {approved: Approved; passkey: string}) => {
      await run(`DELETE FROM merge_used WHERE until <= ? AND NOT (${REMOVAL} AND heard_at IS NULL)`, now - DAY)
      return first<Row>('INSERT INTO merge_used (once, until, approved, passkey, at, taken_at) VALUES (?1, ?2, ?3, ?4, ?5, ?5) ON CONFLICT DO NOTHING RETURNING *',
        once, until, approval ? noteOf(approval.approved) : null, approval?.passkey ?? null, now)
    },

    /** Takes one that nobody works on any more: the one that was tried the longest ago. After `giveUp`, or it may be too old. */
    takeLeft: (now: number) => first<Row>(`
      UPDATE merge_used SET taken_at = ?1 WHERE once = (SELECT once FROM merge_used WHERE ${OPEN} AND taken_at <= ?1 - ${TAKEN} ORDER BY taken_at LIMIT 1) RETURNING *
    `, now),
    /** Lets anybody try it again. */
    release: ({once, taken_at: takenAt}: Row) => run(`UPDATE merge_used SET taken_at = taken_at - ${TAKEN} WHERE once = ? AND taken_at = ?`, once, takenAt),
    /** `words`: why nothing was merged. That's only for whoever has it now, but that it worked is true whoever says it. */
    end: ({once, taken_at: takenAt}: Row, words: string | null, now: number) => (words === null
      ? run('UPDATE merge_used SET ended_at = ?, words = NULL WHERE once = ? AND heard_at IS NULL', now, once)
      : run('UPDATE merge_used SET ended_at = ?, words = ? WHERE once = ? AND taken_at = ? AND ended_at IS NULL', now, words, once, takenAt)),
    /** Ends those that are too old. */
    giveUp: (words: string, now: number) => run(`UPDATE merge_used SET ended_at = ?1, words = ?2 WHERE ${OPEN} AND at <= ?1 - ${PATIENCE} AND taken_at <= ?1 - ${TAKEN}`, now, words),
    /** Whether it still counts: nobody has ended it or taken it over, and the device is still in. */
    holds: async ({once, taken_at: takenAt}: Row) => await first(`SELECT 1 FROM merge_used WHERE once = ? AND taken_at = ? AND ${OPEN} AND passkey IN (SELECT id FROM merge_passkeys)`, once, takenAt) !== null,
    note: ({once}: Row, {after, asked}: Noted) => run('UPDATE merge_used SET after_id = ?, asked_in = ? WHERE once = ?', after, asked, once),
    approval: (once: string) => first<Row>('SELECT * FROM merge_used WHERE once = ? AND approved IS NOT NULL', once),
    /** Whether exactly that was approved and is being worked on. */
    isGoing: async (approved: Approved) => await first(`SELECT 1 FROM merge_used WHERE ${OPEN} AND approved = ?`, noteOf(approved)) !== null,
    /** Removed devices that the owner hasn't heard of. For as long as it takes: that's how they notice that it wasn't them. */
    untoldRemovals: async (now: number) => (await db.prepare(`SELECT * FROM merge_used WHERE ${REMOVAL} AND heard_at IS NULL AND ended_at <= ? ORDER BY ended_at LIMIT 5`).bind(now - HEARING).all<Row>()).results,
    /** Why approvals came to nothing, if the owner hasn't heard: the latest first, so that nothing that the chat never takes is
     *  in the way. If they've approved something newer of the same pull request, only what comes of that counts. */
    untold: async (now: number) => (await db.prepare(`
      SELECT * FROM merge_used AS one WHERE approved IS NOT NULL AND words IS NOT NULL AND heard_at IS NULL AND ended_at <= ?1 - ${HEARING} AND ended_at > ?1 - ${TELLING}
      AND NOT EXISTS (SELECT 1 FROM merge_used WHERE at > one.at AND ${PULL} = json_extract(one.approved, '$.pull')) ORDER BY ended_at DESC LIMIT 5
    `).bind(now).all<Row>()).results,
    heard: (once: string, now: number) => run('UPDATE merge_used SET heard_at = ? WHERE once = ? AND words IS NOT NULL', now, once),
  }
}
export type Store = ReturnType<typeof connectStore>
