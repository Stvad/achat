import type {ExtensionPicture, OwnExtension, OwnExtensionList, RoomExtension} from '@/chat/api'
import {asEarlier} from '../../../shared/extension'
import {isOn} from './merge'

// What a device keeps of the person's extensions, and what follows from one entry by itself. `own.ts` decides.

/** `wasOff` if the person had turned it off, or achat got stuck in it. Then it doesn't come back on. */
export type Previous = Pick<OwnExtension, 'hash' | 'name' | 'from'> & {wasOff: boolean}
export interface Kept extends OwnExtension {
  /** achat got stuck while it ran, on this device. */
  stuck: boolean
  /** The hash of the code that it was in the last time, also once there's other code. It doesn't start again here by another device's word. */
  stuckIn: string | null
  /** Its code wasn't there to look at when the person agreed to the others. */
  unseen: boolean
  /** Where it may answer by itself, on this device only: with several, each would answer. Null once it's off or its code
   *  is another. `name` is what the person was asked about. For `open`, they were told that anyone may come in. */
  answers: {hash: string; name: string; rooms: readonly string[]; open: readonly string[]} | null
  /** The version before, which they had agreed to as well, as long as this device has its code. For one of a room only once a version
   *  came without asking. Then it's the last one that they were told about. */
  previous: Previous | null
  /** The hash of code that came to another device without asking, but too late: they had said by then that new versions have to ask. So
   *  it waits here until they've looked at it, wherever that is. */
  waits: string | null
}
/** Where the account has the pictures of a version, which this device hasn't asked for yet. That isn't the same as none. `isEarlier` if they stand for those of another
 *  version, which has none. */
export type PicturesAt = Pick<OwnExtension, 'at' | 'hash'> & {isEarlier?: true}
export type Shown = readonly ExtensionPicture[] | PicturesAt
export const isKnown = (pictures: Shown): pictures is readonly ExtensionPicture[] => Array.isArray(pictures)
/** The same, also if they aren't known yet. */
export const shownAsEarlier = (pictures: Shown): Shown => (isKnown(pictures) ? asEarlier(pictures) : {...pictures, isEarlier: true})
export interface Known {
  name: string
  bare: string
}
export interface Copy {
  /** This device's name among the person's devices, for what's switched off here. */
  device: string
  /** The account's list that the person agreed to follow on this device, or that this device made, as it was last seen. The revision
   *  is 0 until the account is known to have it. */
  follows: Pick<OwnExtensionList, 'id' | 'revision'> | null
  /** One that they don't want to be asked about. */
  notNow: string | null
  extensions: readonly Kept[]
  /** Where this device's copies of the code are, by hash. */
  code: Readonly<Record<string, string>>
  /** Those of them that are too long for an entry of the account's data. */
  longCode: Readonly<Record<string, string>>
  /** What came with code of their own, by its hash, until nothing has that code any more. The account has it beside the code, but perhaps not yet. */
  pictures: Readonly<Record<string, Shown>>
  /** Where there's code in the account that the list named no more. It goes at the next start, unless it's used again by
   *  then: at once, it could be what another device is just starting to use. */
  leftOver: readonly string[]
  /** What this device has read in code, by its hash: what it calls itself, and the hash of it without what sending adds (`asBeforeSending`). Older entries of chats'
   *  extensions don't have their name, and one that an older achat changed can have that of another version. Not told to other devices: it would count as a
   *  change, and weigh as much as a decision. */
  known: Readonly<Record<string, Known>>
  /** The rooms where the person decided here what's on, and the room hasn't been told yet (`telling.ts`). */
  toTell: readonly string[]
}
/** After so many versions that nobody looked at, the next one asks. */
export const MOST_UNTOLD = 10
/** How much a decision by hand about one of a room counts as a change (`merge`): more than all that can come to a device by itself before somebody presses “OK”
 *  there, which is each version, and for each and the one before them where its code is by now. So what only came never outweighs it. */
export const BY_HAND = 2 * (MOST_UNTOLD + 1)
export const NOWHERE: readonly string[] = []
const NOTHING: Omit<Copy, 'device'> = {follows: null, notNow: null, extensions: [], code: {}, longCode: {}, pictures: {}, leftOver: [], known: {}, toTell: []}
/** Long code stands apart. An achat from before there was any would try to save it, fail, and then tell the other devices nothing any more, not even an off. */
export const toStore = (copy: Copy): string => JSON.stringify({...copy, code: Object.fromEntries(Object.entries(copy.code).filter(([hash]) => !copy.longCode[hash]))})

export const read = (key: string): Copy => {
  const none = {...NOTHING, device: crypto.randomUUID().slice(0, 8)}
  try {
    const copy = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<Copy> | null // only achat writes there
    // Older ones don't say whose an extension was, and can have half of a character in a name. The engine saves no list with that.
    return copy && Array.isArray(copy.extensions) && copy.code ? {...none, ...copy, code: {...copy.code, ...copy.longCode}, extensions: copy.extensions.map(each => ({...each, name: (each.name ?? '').toWellFormed(), from: each.from ?? null, previous: typeof each.previous?.wasOff === 'boolean' ? each.previous : null, waits: each.waits ?? null, stuckIn: each.stuckIn ?? (each.stuck ? each.hash : null)}))} : none
  } catch {
    return none
  }
}
export const plain = ({id, carried, name, from, hash, at, rooms, removed, changes, offs, version, takes, asks, came, kept}: OwnExtension): OwnExtension =>
  ({id, carried, name, from, hash, at, rooms, removed, changes, offs, ...(version && {version}), ...(takes && {takes}), ...(asks && {asks}), ...(came && {came}), ...(kept && {kept})})
export const isThere = ({removed}: OwnExtension) => !removed
export const isOwn = ({carried}: OwnExtension) => carried === null
/** Whether the account has an entry for its code. */
export const hasPlace = ({removed, at}: OwnExtension) => !removed && at !== ''
/** Whether they agreed to any code of it, though it may be off now. */
export const hasAgreedCode = ({removed, hash}: OwnExtension) => !removed && hash !== ''
/** Versions that came without asking, and nobody has been told yet. */
export const untold = ({came = []}: Pick<OwnExtension, 'came'>) => came.filter(({told}) => !told)
export const hasNews = (extension: Pick<OwnExtension, 'came'>) => untold(extension).length > 0
/** Whether nobody has looked yet at the code that it has. */
export const isUntold = (extension: Pick<OwnExtension, 'came' | 'hash'>) => untold(extension).some(({hash}) => hash === extension.hash)
/** Of one of a room: the message with the version that they have on, whether or not it runs on this device. Null if none is. */
export const onThere = (extension: Kept | undefined) => (extension?.carried && isOn(extension) && hasAgreedCode(extension) ? extension.carried.eventId : null)
export const isWaiting = (extension: Kept) => extension.waits !== null && extension.waits === extension.hash && (isUntold(extension) || !extension.version)
/** Whether it doesn't run here before they've looked at it, though it may on another device. */
export const waitsHere = (extension: Kept) => extension.unseen || isWaiting(extension)
const isOnHere = (extension: Kept) => hasAgreedCode(extension) && isOn(extension) && !waitsHere(extension)
export const mayRunHere = (extension: Kept) => isOnHere(extension) && !extension.stuck
/** One of a room that's off leaves no copy here. The room has the code. One that achat got stuck in does: by then, the server may have lost it. */
export const keepsCopy = (extension: Kept) => (isOwn(extension) ? isThere(extension) : isOnHere(extension))
/** Where it may still answer by itself, after something was decided. */
export const stillAnswering = (extension: Kept): Kept['answers'] => {
  const {answers, hash, rooms} = extension
  if (!answers || !mayRunHere(extension) || answers.hash !== hash) return null
  const left = answers.rooms.filter(roomId => rooms === null || rooms.includes(roomId))
  return left.length === answers.rooms.length ? answers : left.length ? {...answers, rooms: left} : null
}
export const UNKNOWN: Omit<Kept, 'id'> = {carried: null, name: '', from: null, hash: '', at: '', rooms: null, removed: false, changes: 0, offs: {}, stuck: false, stuckIn: null, unseen: false, answers: null, previous: null, waits: null}
/** What becomes the version before once there's other code. Never code that they hadn't agreed to, and for one of a room the last one
 *  that they know. */
export const previousFor = (now: Kept, next: Pick<OwnExtension, 'hash' | 'carried' | 'came'>): Kept['previous'] => {
  if (next.carried && !hasNews(next)) return null
  const isKnown = hasAgreedCode(now) && !now.unseen && !hasNews(now)
  // Also the same code, if that came without asking: the next one that comes has to be compared with something.
  return isKnown && (now.hash !== next.hash || next.carried) ? {hash: now.hash, name: now.name, from: now.from, wasOff: !isOn(now) || now.stuck} : now.previous
}
/** The hash of the last code that they know: what stays the same in another version is something that they never saw, otherwise.
 *  Null if there's none. */
export const knownHash = (extension: Kept): string | null => (hasNews(extension) ? extension.previous?.hash ?? null : hasAgreedCode(extension) && !extension.unseen ? extension.hash : null)
/** The id of what the person decided about a room's extension. Their own have a random one without a space. */
export const idOf = (roomId: string, {id}: Pick<RoomExtension, 'id'>) => `${roomId} ${id}`
