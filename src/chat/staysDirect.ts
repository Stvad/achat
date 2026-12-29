import type {ChatCore} from './core'
import {invitationIn} from './invitationIn'
import {inTime} from './people'
import {until} from './until'

/** What the engine heard from the server comes within a second or so. */
const HEARD_MS = 5000
const LONGEST_MS = 20_000
/** After a start it can take a while until the engine has heard what became of a room. */
const AFTER_START_MS = 60_000

/** Then the user: the direct chats that are being accepted here. achat can be closed after the server let them in, before the rest is done. */
const KEY = 'achat.becomes-direct '
/** For signing out. */
export const forgetBecomingDirect = async (): Promise<void> => Object.keys(localStorage).filter(key => key.startsWith(KEY)).forEach(key => localStorage.removeItem(key))
const createNotes = (userId: string) => {
  const key = KEY + userId
  const read = (): string[] => {
    try {
      const ids: unknown = JSON.parse(localStorage.getItem(key) ?? '[]')
      return Array.isArray(ids) ? ids.filter(id => typeof id === 'string') : []
    } catch {
      return []
    }
  }
  const write = (ids: readonly string[]) => {
    try {
      if (ids.length) localStorage.setItem(key, JSON.stringify(ids))
      else localStorage.removeItem(key)
    } catch (error) {
      console.warn('That a chat is direct isn’t noted', error)
    }
  }
  return {read, add: (roomId: string) => write([...new Set([...read(), roomId])]), remove: (roomIds: readonly string[]) => write(read().filter(id => !roomIds.includes(id)))}
}

const listsIn = (content: unknown): string[] => Object.values(Object(content) as Record<string, unknown>).flatMap(ids => (Array.isArray(ids) ? ids as string[] : []))

/**
 * Accepting an invitation to a direct chat adds it to the account's list of those (`m.direct`). The engine takes the list that it
 * heard last, puts the chat in and writes all of it. So of two accepted right after each other, or on two devices, the second
 * takes the first one out again, and then that's a group.
 *
 * So the next one waits until the engine has heard of the one before. And after each, this looks at what the server has, and
 * puts in what's missing: of several devices, whichever wrote last looks last.
 */
export const createStaysDirect = ({engine, userId, rooms, listed}: Pick<ChatCore, 'engine' | 'userId' | 'rooms' | 'listed'>) => {
  const {account} = engine.rpc
  const notes = createNotes(userId)
  /** The direct chats that this device was invited to, until no invitation to one waits any more. */
  const direct = new Set<string>()
  let settled: Promise<unknown> = Promise.resolve()

  const isInvited = (roomId: string) => rooms().some(room => room.room_id === roomId && room.state === 'invited')
  const waiting = () => rooms().filter(room => room.state === 'invited' && room.is_direct && room.room_kind !== 'space').map(({room_id}) => room_id)
  const joined = (ids: ReadonlySet<string> = direct) => rooms().filter(room => room.state === 'joined' && ids.has(room.room_id))
  const isHeard = (roomId: string) => joined().every(room => room.is_direct) && joined().some(({room_id}) => room_id === roomId)
  /** Whether there was any. */
  const putInMissing = async (ids?: ReadonlySet<string>): Promise<boolean> => {
    const kept = listsIn(await account.data({event_type: 'm.direct'}))
    const missing = joined(ids).filter(({room_id}) => !kept.includes(room_id))
    for (const {room_id} of missing) await account.setDirect({room_id, direct: true})
    return missing.length > 0
  }
  const settle = async (roomId: string) => {
    await until(() => isHeard(roomId), HEARD_MS)
    if (await putInMissing()) await until(() => isHeard(roomId), HEARD_MS)
    if (!isInvited(roomId)) notes.remove([roomId])
    if (!waiting().length) direct.clear()
  }
  const failed = (error: unknown) => console.warn('Whether chats are still direct isn’t known', error)

  const finishLast = async () => {
    const begun = new Set(notes.read())
    if (!begun.size) return
    await listed
    await until(() => joined(begun).length === begun.size, AFTER_START_MS) // one that isn't in the list may only not be there yet
    await putInMissing(begun)
    notes.remove([...begun].filter(id => !isInvited(id)))
  }
  void finishLast().catch(failed) // then at the next start

  /** `accept` joins that room, which may be any. */
  return async <T>(roomId: string, accept: () => Promise<T>): Promise<T> => {
    await settled
    waiting().forEach(id => direct.add(id))
    const isDirect = !!(await invitationIn({engine, userId}, roomId))?.isDirect
    if (isDirect) {
      direct.add(roomId)
      notes.add(roomId)
    }
    try {
      return await accept()
    } finally {
      // Also after an error: it can have come after the server let them in.
      if (isDirect) settled = inTime(settle(roomId).catch(failed), undefined, LONGEST_MS)
    }
  }
}
