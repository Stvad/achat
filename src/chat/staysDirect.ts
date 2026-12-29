import type {ChatCore} from './core'
import {invitationIn} from './invitationIn'
import {createKeptIds, forgetKeptIds} from './keptIds'
import {inTime} from './people'
import {until, within} from './until'

/** What the engine heard from the server comes within a second or so. */
const HEARD_MS = 5000
const LONGEST_MS = 20_000
/** After a start it can take a while until the engine has heard what became of a room. */
const AFTER_START_MS = 60_000

/** The direct chats that are being accepted here. achat can be closed after the server let them in, before the rest is done. */
const KIND = 'achat.becomes-direct'
/** For signing out. */
export const forgetBecomingDirect = forgetKeptIds(KIND)

const listsIn = (content: unknown): string[] => Object.values(Object(content) as Record<string, unknown>).flatMap(ids => (Array.isArray(ids) ? ids as string[] : []))

/**
 * Accepting an invitation to a direct chat adds it to the account's list of those (`m.direct`). The engine takes the list that it
 * heard last, puts the chat in and writes all of it. So of two accepted right after each other, or on two devices, the second
 * takes the first one out again, and then that's a group.
 *
 * So the next one waits until the engine has heard of the one before. And after each, this looks at what the server has, and
 * puts in what's missing: of several devices, whichever wrote last looks last.
 */
export const createStaysDirect = ({engine, userId, rooms, listed, onDispose}: Pick<ChatCore, 'engine' | 'userId' | 'rooms' | 'listed' | 'onDispose'>) => {
  const {account} = engine.rpc
  const notes = createKeptIds(KIND, userId)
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
    if (isInvited(roomId)) finishLater() // the list can take longer to say that they're in
    else notes.remove([roomId])
    if (!waiting().length) direct.clear()
  }
  const failed = (error: unknown) => console.warn('Whether chats are still direct isn’t known', error)

  const finish = async () => {
    const begun = new Set(notes.all())
    if (!begun.size) return
    await listed
    await until(() => joined(begun).length === begun.size, AFTER_START_MS) // one that isn't in the list may only not be there yet
    await putInMissing(begun)
    notes.remove([...begun].filter(id => !isInvited(id)))
  }
  let [isFinishing, isAskedAgain] = [false, false]
  /** What couldn't be done before. If it fails, again with the next connection. */
  const finishLater = () => {
    isAskedAgain = isFinishing
    if (isFinishing) return
    isFinishing = true
    void within(AFTER_START_MS + LONGEST_MS, finish(), 'The server doesn’t answer.').catch(failed).finally(() => {
      isFinishing = false
      if (isAskedAgain) finishLater()
    })
  }
  finishLater()
  onDispose(engine.onEvent(event => { if (event.type === 'sync_status' && event.state === 'live') finishLater() }))

  /** `accept` joins that room, which may be any. Null if `mayJoin` says no by the time that it can. */
  return async <T>(roomId: string, accept: () => Promise<T>, mayJoin: () => Promise<boolean>): Promise<T | null> => {
    const isDirect = !!(await invitationIn({engine, userId}, roomId))?.isDirect
    if (isDirect) await settled
    waiting().forEach(id => direct.add(id)) // another device may be accepting them, and this one's list can lack those
    if (!await mayJoin()) return null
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
