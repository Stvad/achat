import type {ChatCore} from './core'
import {invitationIn} from './invitationIn'
import {createKeptIds, forgetKeptIds} from './keptIds'
import {inTime} from './people'
import {until, within} from './until'

/** What the engine heard from the server comes within a second or so. */
const HEARD_MS = 5000
const LONGEST_MS = 20_000
const LOOK_MS = 4000
/** After a start it can take a while until the engine has heard what became of a room. */
const AFTER_START_MS = 60_000

/** achat can be closed after the server let them in, before the rest is done. So it notes the direct chats that are being accepted here, and which
 *  others may get lost by that. */
const [BECOMES, AT_RISK] = ['achat.becomes-direct', 'achat.stays-direct']
/** For signing out. */
export const forgetBecomingDirect = async (): Promise<void> => void await Promise.all([BECOMES, AT_RISK].map(kind => forgetKeptIds(kind)()))

/** A person and a room, which have no spaces in them. */
type Entry = `${string} ${string}`
const partsOf = (entry: Entry) => entry.split(' ') as [personId: string, roomId: string]
/** Other apps write the list as well. */
const entriesIn = (content: unknown): Entry[] => Object.entries(Object(content) as Record<string, unknown>)
  .flatMap(([personId, ids]) => (Array.isArray(ids) ? ids.filter(id => typeof id === 'string').map((id): Entry => `${personId} ${id}`) : []))
const withEntries = (content: unknown, entries: readonly Entry[]) => {
  const lists = {...Object(content) as Record<string, unknown>}
  for (const [personId, roomId] of entries.map(partsOf)) lists[personId] = [...(Array.isArray(lists[personId]) ? lists[personId] as unknown[] : []), roomId]
  return lists
}

/**
 * Accepting an invitation to a direct chat adds it to the account's list of those (`m.direct`). The engine takes the list that it
 * heard last, puts the chat in and writes all of it. So of two accepted right after each other, or on two devices, the second
 * takes the first one out again, and then that's a group. So does it with a chat with a friend that was begun on another device just now.
 *
 * So the next one waits until the engine has heard of the one before. Right before each, this looks at what the server has: what
 * the engine doesn't know of that is at risk. And after each it looks again, and puts in what's missing: of several devices, whichever
 * wrote last looks last.
 */
export const createStaysDirect = ({engine, userId, rooms, listed, onDispose}: Pick<ChatCore, 'engine' | 'userId' | 'rooms' | 'listed' | 'onDispose'>) => {
  const {account} = engine.rpc
  const notes = createKeptIds(BECOMES, userId)
  const atRisk = createKeptIds(AT_RISK, userId)
  /** The direct chats that this device was invited to, until each was accepted and is on the server's list. */
  const direct = new Set<string>()
  let settled: Promise<unknown> = Promise.resolve()

  const isInvited = (roomId: string) => rooms().some(room => room.room_id === roomId && room.state === 'invited')
  const waiting = () => rooms().filter(room => room.state === 'invited' && room.is_direct && room.room_kind !== 'space').map(({room_id}) => room_id)
  const joined = (ids: ReadonlySet<string> = direct) => rooms().filter(room => room.state === 'joined' && ids.has(room.room_id))
  const isHeard = (roomId: string) => joined().every(room => room.is_direct) && joined().some(({room_id}) => room_id === roomId)
  const read = () => account.data({event_type: 'm.direct'})
  /** What the engine would leave out. Null if that can't be known. What it knows and is gone afterwards, somebody took out on purpose. */
  const findAtRisk = async (): Promise<Entry[] | null> => {
    const found = await inTime(read().then(content => ({content})), null, LOOK_MS)
    if (!found) return null
    const known = new Set(rooms().flatMap(room => (room.state === 'joined' ? room.direct_targets.map((id): Entry => `${id} ${room.room_id}`) : [])))
    return entriesIn(found.content).filter(entry => !known.has(entry))
  }
  /** Whether there was any. */
  const putInMissing = async (ids?: ReadonlySet<string>): Promise<boolean> => {
    const content = await read()
    const kept = entriesIn(content)
    const noted = atRisk.all() as Entry[]
    const lost = noted.filter(entry => !kept.includes(entry))
    if (lost.length) await account.setData({event_type: 'm.direct', content: withEntries(content, lost)})
    const there = new Set([...kept, ...lost].map(entry => partsOf(entry)[1]))
    const missing = joined(ids).filter(({room_id}) => !there.has(room_id))
    for (const {room_id} of missing) await account.setDirect({room_id, direct: true})
    atRisk.remove(noted)
    return lost.length + missing.length > 0
  }
  const settle = async (roomId: string) => {
    await until(() => isHeard(roomId), HEARD_MS)
    if (await putInMissing()) await until(() => isHeard(roomId), HEARD_MS)
    joined().forEach(({room_id}) => direct.delete(room_id))
    if (isInvited(roomId)) finishLater() // the list can take longer to say that they're in
    else notes.remove([roomId])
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

  /** `accept` joins that room, which may be any. Null if `mayJoin` says no by the time that it can. It's not `isSafe` if another direct chat
   *  could get lost by it, unnoticed. */
  return async <T>(roomId: string, accept: () => Promise<T>, mayJoin: (isSafe: boolean) => Promise<boolean>): Promise<T | null> => {
    const isDirect = !!(await invitationIn({engine, userId}, roomId))?.isDirect
    if (isDirect) await settled
    waiting().forEach(id => direct.add(id)) // another device may be accepting them, and this one's list can lack those
    const others = isDirect ? await findAtRisk() : []
    if (!await mayJoin(others !== null)) return null
    others?.forEach(atRisk.add)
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
