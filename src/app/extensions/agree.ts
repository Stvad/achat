import type {OwnExtension, RoomExtension} from '@/chat/api'
import {isSameName, keyOfName} from '../../../shared/extension'
import {BY_HAND, hasAgreedCode, hasNews, idOf, isOwn, isThere, previousFor, UNKNOWN, type Kept} from './kept'
import {askedAgain, isOn, switchedOff, switchedOn} from './merge'

// What a yes to one version does everywhere else that the person has one with its name. `own.ts` says it.

type Carried = NonNullable<OwnExtension['carried']>
/** What a chat has in the place of the one that they have there. `same` if it names exactly the code that they said yes to, `unknown` if nobody could say whether
 *  it still has one. */
export type There = {is: 'same'; extension: Pick<RoomExtension, 'eventId'>; version: string} | {is: 'other' | 'gone' | 'unknown'}
/** What they've just sent to a chat, which has it now. */
export interface Posted {
  roomId: string
  extension: Pick<RoomExtension, 'id' | 'eventId'>
  version: string
}
/** A yes to exactly this code, which the person has looked at, now or when they agreed to it before. */
export interface Yes {
  name: string
  from: OwnExtension['from']
  hash: string
  /** Where the code of their own is in the account, or will be. */
  at: string
  isNamed: (extension: Kept) => boolean
  nameOf: (extension: Kept) => string
  /** Whether that's the same code, apart from what sending adds. */
  isSame: (hash: string) => boolean
  there: (carried: Carried) => There
  /** The chats that have got it from them. */
  posted?: readonly Posted[]
  /** This device's name, for what's switched off. */
  device: string
}

/** The id of their own one that takes the place of a chat's, only there. The same on all devices, or two that hear the same yes would make two. */
export const insteadIdOf = (carried: Pick<Carried, 'roomId' | 'id'>, nth = 1): string => `instead${nth > 1 ? ` (${nth})` : ''} of ${idOf(carried.roomId, carried)}`
/** The first that's free: whoever gave the one before another name has two that are different now. */
export const freeInsteadId = (all: readonly Kept[], carried: Pick<Carried, 'roomId' | 'id'>, isNamed: Yes['isNamed']): string => {
  const isTaken = (id: string) => all.some(each => each.id === id && isThere(each) && !isNamed(each))
  let nth = 1
  while (isTaken(insteadIdOf(carried, nth))) nth++
  return insteadIdOf(carried, nth)
}
/**
 * Each of those keeps which offs of the chat's one it knows, as if other devices had switched it off. An off that somebody said before they heard of the yes was about what
 * works there, whichever one that is, so with `isNews` it counts for this one too, until someone who knows of it switches it on. Where the person saw both, it's known.
 * One that has another name by now is another extension.
 */
export const withOffsOfChats = (all: readonly Kept[], nameOf: Yes['nameOf'], isNews: boolean): readonly Kept[] => all.map(each => {
  const itsId = isOwn(each) && /^instead(?: \(\d+\))? of ([^]*)$/.exec(each.id)?.[1]
  const chats = itsId ? all.find(({id}) => id === itsId) : undefined
  const names = chats && [nameOf(each), nameOf(chats)]
  const offs = Object.entries((names && (names.includes('') || isSameName(names[0], names[1])) && chats.offs) || {}).flatMap(([device, [times, takenBack]]) => {
    const [there, [known, before]] = [`${device} there`, each.offs[`${device} there`] ?? [0, 0]]
    // One that's off or gone here was seen on by nobody, though another device may just be bringing it back.
    const isKnown = isOn(each) && (!isNews || takenBack === times)
    return times > known ? [[there, [times, isKnown ? times : before]] as const] : []
  })
  return offs.length ? {...each, offs: {...each.offs, ...Object.fromEntries(offs)}} : each
})

export const isOnlyIn = ({rooms}: Pick<Kept, 'rooms'>, roomId: string) => rooms?.length === 1 && rooms[0] === roomId
/** The id of their own one that they've added to just one chat. The same on all devices, or two that add it while they're apart would make two, and an off would end
 *  one of them. Not that of one that has another name by now, or that they've put
 *  elsewhere since. */
export const justInId = (all: readonly Kept[], roomId: string, name: string, nth = 1): string => {
  const id = `just${nth > 1 ? ` (${nth})` : ''} in ${roomId} ${keyOfName(name)}`
  return all.some(each => each.id === id && isThere(each) && !(isSameName(each.name, name) && isOnlyIn(each, roomId))) ? justInId(all, roomId, name, nth + 1) : id
}

/** One that only an older list brought waits until they've decided about it. */
const isOnThere = (extension: Kept) => isOn(extension) && hasAgreedCode(extension) && !extension.unseen

/** What a chat has got from them has that version for them, too. It's on and off there as it was. Where they hadn't decided, it's on if their own one works there, and
 *  otherwise they're asked as about any other. */
const withPosted = (all: readonly Kept[], {name, from, hash, isNamed, isSame, device, posted = []}: Yes): readonly Kept[] => posted.reduce((all, {roomId, extension: {id, eventId}, version}) => {
  const itsId = idOf(roomId, {id})
  const before = all.find(each => each.id === itsId)
  const isOwnThere = all.some(each => !each.carried && isOnThere(each) && (isSame(each.hash) || isNamed(each)) && (each.rooms?.includes(roomId) ?? true))
  if (!before && !isOwnThere) return all
  const now = before ?? {id: itsId, ...UNKNOWN}
  const after: Kept = {
    ...now, name, from, hash, at: '', carried: {roomId, id, eventId}, rooms: [roomId], version, kept: undefined, unseen: false, waits: null, changes: now.changes + 2 * BY_HAND,
    offs: before && !isOnThere(before) ? switchedOff(before, device) : switchedOn(now), stuck: now.stuckIn === hash, previous: hasNews(now) ? now.previous : null,
  }
  return before ? all.map(each => (each === before ? after : each)) : [...all, after]
}, all)

/**
 * All of them after a yes. `id` is the one where they said it, which has that version already. What's on stays on, and what's off stays off.
 *
 * A chat's one can only be a version that the chat has. Where that's another one, theirs takes its place, as one of their own.
 */
export const inAllPlaces = (all: readonly Kept[], yes: Yes, id: string | null): readonly Kept[] => {
  const {name, from, hash, at, isNamed, nameOf, isSame, there, device} = yes
  const isMeant = (each: Kept) => each.id !== id && !isSame(each.hash) && isNamed(each)
  const moved = withPosted(all, yes).map((each): Kept => {
    if (!isMeant(each)) return each
    const next = {...each, name, from, hash, changes: each.changes + (each.carried ? 2 * BY_HAND : 1), stuck: each.stuckIn === hash}
    if (!each.carried) return isThere(each) ? {...next, at, previous: previousFor(each, {hash, carried: null})} : each
    const now = isOnThere(each) ? there(each.carried) : null
    return now?.is !== 'same' ? each
      : {...next, at: '', carried: {...each.carried, eventId: now.extension.eventId}, version: now.version, kept: undefined, waits: null, previous: hasNews(each) ? each.previous : null}
  })
  const worksIn = (roomId: string, {carried, rooms}: Kept) => (carried ? carried.roomId === roomId && !['gone', 'unknown'].includes(there(carried).is) : rooms?.includes(roomId) ?? true)
  const instead = new Map<string, Kept>()
  const isCovered = ({roomId}: Carried) => moved.some(each => isThere(each) && isSame(each.hash) && isOnThere(each) && worksIn(roomId, each))
  const after = moved.map((each): Kept => {
    const {carried} = each
    if (!carried || !isMeant(each) || !isOnThere(each)) return each
    const {is} = there(carried)
    if ((is === 'gone' || is === 'unknown') && !isCovered(carried)) return each // one that's gone can come back
    if (!isCovered(carried)) instead.set(carried.roomId, each)
    // Said apart from the off, which the other devices may hear only later, and until then a new version would come there by itself.
    return {...each, offs: switchedOff(each, device), ...(each.takes && {asks: askedAgain(each, device)}), stuck: false, ...(each.kept && {kept: undefined, changes: each.changes + 1})}
  })
  const ones = [...instead.values()].map((each): Kept => {
    const itsId = freeInsteadId(after, each.carried!, isNamed)
    const before = after.find(one => one.id === itsId) ?? {id: itsId, ...UNKNOWN}
    // They can have moved it to other chats since.
    const also = isThere(before) && isOn(before) ? before.rooms ?? [] : []
    return {
      ...before, name, from, hash, at, rooms: [...new Set([...also, each.carried!.roomId])], removed: false, unseen: false, changes: before.changes + 1, offs: switchedOn(before),
      stuck: each.stuckIn === hash, stuckIn: each.stuckIn, previous: previousFor({...each, name: nameOf(each)}, {hash, carried: null}),
    }
  })
  return [...after.map(each => ones.find(one => one.id === each.id) ?? each), ...ones.filter(one => !after.some(each => each.id === one.id))]
}
