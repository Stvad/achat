import type {ChatCore} from './core'
import {invitationIn} from './invitationIn'
import {createKeptIds, forgetKeptIds} from './keptIds'
import {until, within} from './until'

/** After a start it can take a while until the engine has heard what became of a room. */
const HEARD_MS = 60_000
const LONGEST_MS = 80_000
/** For how long another device that accepts the same ones can write over what this one wrote. After that, somebody made it a group. */
const FRESH_MS = 60_000
/** The server lists a chat by the people in it. If nobody is, it never gets there. */
const MOST_TIMES = 3

const KIND = 'achat.becomes-direct'
/** For signing out. The version of 29 December 2026 noted others' chats as well. */
export const forgetBecomingDirect = async (): Promise<void> => void await Promise.all([KIND, 'achat.stays-direct'].map(kind => forgetKeptIds(kind)()))

/** The rooms in `m.direct`. */
export const listedIn = (content: unknown): unknown[] => Object.values(Object(content) as Record<string, unknown>).flatMap(ids => (Array.isArray(ids) ? ids as unknown[] : []))

/**
 * Accepting an invitation to a direct chat has two steps: the server lets them in, and the engine adds the chat to the account's list of direct
 * ones (`src/engine/directChats.ts`). achat can be closed in between, or the second one fail, or another device write the list at the
 * same moment. Then the chat would be a group for good. So each is noted first, and looked up afterwards, also at the next start, and for a while whenever the list changes.
 */
export const createStaysDirect = ({engine, userId, rooms, listed, onDispose}: Pick<ChatCore, 'engine' | 'userId' | 'rooms' | 'listed' | 'onDispose'>) => {
  const {account} = engine.rpc
  const notes = createKeptIds(KIND, userId)
  const accepted = new Map<string, number>()
  const fresh = () => [...accepted].filter(([, at]) => at > Date.now() - FRESH_MS).map(([roomId]) => roomId)
  const putIn = new Map<string, number>()
  const isIn = (roomId: string, state: 'joined' | 'invited') => rooms().some(room => room.room_id === roomId && room.state === state)

  const finish = async () => {
    const begun = [...new Set([...notes.all(), ...fresh()])]
    if (!begun.length) return
    await listed
    await until(() => begun.every(id => isIn(id, 'joined')), HEARD_MS) // one that isn't in the list may only not be there yet
    const kept = listedIn(await account.data({event_type: 'm.direct'}))
    for (const room_id of begun) {
      const times = putIn.get(room_id) ?? 0
      if (!isIn(room_id, 'joined') || kept.includes(room_id) || times === MOST_TIMES) continue
      await account.setDirect({room_id, direct: true})
      putIn.set(room_id, times + 1) // not one that failed
    }
    notes.remove(begun.filter(id => !isIn(id, 'invited')))
  }
  let [isFinishing, isAskedAgain] = [false, false]
  /** If it fails, again with the next connection. */
  const finishSoon = () => {
    isAskedAgain = isFinishing
    if (isFinishing) return
    isFinishing = true
    void within(LONGEST_MS, finish(), 'The server doesn’t answer.').catch(error => console.warn('Whether chats are still direct isn’t known', error)).finally(() => {
      isFinishing = false
      if (isAskedAgain) finishSoon()
    })
  }
  finishSoon()
  onDispose(engine.onEvent(event => {
    const isListNew = event.type === 'account_data_changed' && event.event_type === 'm.direct' && fresh().length > 0
    if (isListNew || (event.type === 'sync_status' && event.state === 'live')) finishSoon()
  }))

  /** `accept` joins that room, which may be any. Null if `mayJoin` says no by the time that it can. */
  return async <T>(roomId: string, accept: () => Promise<T>, mayJoin: () => Promise<boolean>): Promise<T | null> => {
    const isDirect = !!(await invitationIn({engine, userId}, roomId))?.isDirect
    if (!await mayJoin()) return null
    if (isDirect) notes.add(roomId)
    try {
      const joined = await accept()
      if (isDirect) accepted.set(roomId, Date.now())
      return joined
    } finally {
      if (isDirect) finishSoon() // also after an error: it can have come after the server let them in
    }
  }
}
