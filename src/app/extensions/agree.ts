import type {OwnExtension, RoomExtension} from '@/chat/api'
import {hasAgreedCode, hasNews, idOf, isThere, previousFor, UNKNOWN, type Kept} from './kept'
import {isOn, switchedOff, switchedOn} from './merge'

// What a yes to one version does everywhere else that the person has one with its name. `own.ts` says it.

type Carried = NonNullable<OwnExtension['carried']>
/** What a chat has in the place of the one that they have there. `same` if it names exactly the code that they said yes to, `unknown` if nobody could say whether
 *  it still has one. */
export type There = {is: 'same'; extension: Pick<RoomExtension, 'eventId'>; version: string} | {is: 'other' | 'gone' | 'unknown'}
/** A yes to exactly this code, which the person has looked at, now or when they agreed to it before. */
export interface Yes {
  name: string
  from: OwnExtension['from']
  hash: string
  /** Where the code of their own is in the account, or will be. */
  at: string
  isNamed: (extension: Kept) => boolean
  /** Whether that's the same code, apart from what sending adds. */
  isSame: (hash: string) => boolean
  there: (carried: Carried) => There
  /** This device's name, for what's switched off. */
  device: string
}

/** The id of their own one that takes the place of a chat's, only there. The same on all devices, or two that hear the same yes would make two. */
export const insteadIdOf = (carried: Pick<Carried, 'roomId' | 'id'>) => `instead of ${idOf(carried.roomId, carried)}`

/** One that only an older list brought waits until they've decided about it. */
const isOnThere = (extension: Kept) => isOn(extension) && hasAgreedCode(extension) && !extension.unseen

/**
 * All of them after a yes. `id` is the one where they said it, which has that version already. What's on stays on, and what's off stays off.
 *
 * A chat's one can only be a version that the chat has. Where that's another one, theirs takes its place, as one of their own.
 */
export const inAllPlaces = (all: readonly Kept[], {name, from, hash, at, isNamed, isSame, there, device}: Yes, id: string | null): readonly Kept[] => {
  const isMeant = (each: Kept) => each.id !== id && !isSame(each.hash) && isNamed(each)
  const moved = all.map((each): Kept => {
    if (!isMeant(each)) return each
    const next = {...each, name, from, hash, changes: each.changes + 1, stuck: each.stuckIn === hash}
    if (!each.carried) return isThere(each) ? {...next, at, previous: previousFor(each, {hash, carried: null})} : each
    const now = isOnThere(each) ? there(each.carried) : null
    return now?.is !== 'same' ? each
      : {...next, at: '', carried: {...each.carried, eventId: now.extension.eventId}, version: now.version, kept: undefined, waits: null, previous: hasNews(each) ? each.previous : null}
  })
  const worksIn = (roomId: string, {carried, rooms}: Kept) => (carried ? carried.roomId === roomId && !['gone', 'unknown'].includes(there(carried).is) : rooms?.includes(roomId) ?? true)
  const instead = new Map<string, Kept>()
  const isCovered = ({roomId}: Carried) => instead.has(roomId) || moved.some(each => isThere(each) && isSame(each.hash) && isOnThere(each) && worksIn(roomId, each))
  const after = moved.map((each): Kept => {
    const {carried} = each
    if (!carried || !isMeant(each) || !isOnThere(each)) return each
    const {is} = there(carried)
    if (is === 'gone' || (is === 'unknown' && !isCovered(carried))) return each
    if (!isCovered(carried)) instead.set(carried.roomId, each)
    return {...each, offs: switchedOff(each, device), stuck: false, ...(each.kept && {kept: undefined, changes: each.changes + 1})}
  })
  const ones = [...instead.values()].map((each): Kept => {
    const itsId = insteadIdOf(each.carried!)
    const before = after.find(one => one.id === itsId) ?? {id: itsId, ...UNKNOWN}
    return {
      ...before, name, from, hash, at, rooms: [each.carried!.roomId], removed: false, unseen: false, changes: before.changes + 1, offs: switchedOn(before),
      stuck: each.stuckIn === hash, stuckIn: each.stuckIn, previous: previousFor(each, {hash, carried: null}),
    }
  })
  return [...after.map(each => ones.find(one => one.id === each.id) ?? each), ...ones.filter(one => !after.some(each => each.id === one.id))]
}
