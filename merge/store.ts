// Which passkeys count, and what was used up. The tables are in worker/migrations/0010_merge.sql.
import type {Database} from '../worker/database'
import type {Passkey} from './passkey'

export interface Device extends Passkey {
  name: string
  added_at: number
}

export const connectStore = (db: Database) => {
  const first = <Row>(sql: string, ...values: (string | number)[]) => db.prepare(sql).bind(...values).first<Row>()
  return {
    secret: async () => (await first<{secret: string}>('SELECT secret FROM merge_secret'))!.secret,
    device: (id: string) => first<Device>('SELECT * FROM merge_passkeys WHERE id = ?', id),
    devices: async () => (await db.prepare('SELECT * FROM merge_passkeys ORDER BY added_at, id').all<Device>()).results,
    add: ({id, key, name, added_at: at}: Device) => db.prepare('INSERT INTO merge_passkeys (id, key, name, added_at) VALUES (?, ?, ?, ?)').bind(id, key, name, at).run(),
    /** The one that was removed, if it was there. All invitations go too: it may have made one, to come back. */
    remove: async (id: string) => {
      const removed = await first<Device>('DELETE FROM merge_passkeys WHERE id = ? RETURNING *', id)
      await db.prepare('DELETE FROM merge_invitations').bind().run()
      return removed
    },
    /** By a device, if it's still in. */
    invite: (hash: string, until: number, by: string) => db.prepare('INSERT INTO merge_invitations (hash, until) SELECT ?, ? WHERE EXISTS (SELECT 1 FROM merge_passkeys WHERE id = ?)').bind(hash, until, by).run(),
    isInvited: async (hash: string, now: number) => await first('SELECT 1 FROM merge_invitations WHERE hash = ? AND until > ?', hash, now) !== null,
    /** Uses the invitation up. False if it was, or is too old. */
    takeInvitation: async (hash: string, now: number) => await first('DELETE FROM merge_invitations WHERE hash = ? AND until > ? RETURNING hash', hash, now) !== null,
    /** False if it was used before. */
    use: async (once: string, until: number, now: number) => {
      await db.prepare('DELETE FROM merge_used WHERE until <= ?').bind(now).run()
      return await first('INSERT INTO merge_used (once, until) VALUES (?, ?) ON CONFLICT DO NOTHING RETURNING once', once, until) !== null
    },
  }
}
