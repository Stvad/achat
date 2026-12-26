// Which passkeys count, and what was used up. The tables are in worker/migrations/0010_merge.sql.
import type {Database} from '../worker/database'
import type {Passkey} from './passkey'

const HOUR = 60 * 60_000

export interface Device extends Passkey {
  name: string
  added_at: number
}

export const connectStore = (db: Database) => {
  const first = <Row>(sql: string, ...values: (string | number)[]) => db.prepare(sql).bind(...values).first<Row>()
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
    /** The one that was removed, if it was there. All invitations go too: it may have made one, to come back. */
    remove: async (id: string) => {
      const removed = await device(id)
      await db.batch([db.prepare('DELETE FROM merge_passkeys WHERE id = ?').bind(id), db.prepare('DELETE FROM merge_invitations')])
      return removed
    },
    /** By a device, if it's still in. */
    invite: (hash: string, until: number, by: string) => db.prepare('INSERT INTO merge_invitations (hash, until) SELECT ?, ? WHERE EXISTS (SELECT 1 FROM merge_passkeys WHERE id = ?)').bind(hash, until, by).run(),
    isInvited: async (hash: string, now: number) => await first('SELECT 1 FROM merge_invitations WHERE hash = ? AND until > ?', hash, now) !== null,
    /** False if it was used before. Kept for longer than it counts, because another call may still go by an earlier `now`. */
    use: async (once: string, until: number, now: number) => {
      await db.prepare('DELETE FROM merge_used WHERE until <= ?').bind(now - HOUR).run()
      return await first('INSERT INTO merge_used (once, until) VALUES (?, ?) ON CONFLICT DO NOTHING RETURNING once', once, until) !== null
    },
  }
}
