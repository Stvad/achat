import type {CameVersion, ChatApi, ExtensionCode, ExtensionPicture, Fetching, OwnExtension, OwnExtensionList, RoomExtension} from '@/chat/api'
import {hashOf} from '@/chat/hash'
import {Another, Gone, Refused} from '@/chat/codeFiles'
import {checkLength, isLong} from '@/chat/ownExtensions'
import {within} from '@/chat/until'
import {LARGE, Larger, sizeOf} from '../../../shared/codeFile'
import {beginningOf, isSameName, readClaims, asBeforeSending, asEarlier} from '../../../shared/extension'
import {newMessagesFacet} from '../extensionPoints'
import {freeInsteadId, inAllPlaces, isOnlyIn, justInId, withOffsOfChats, type Posted, type There, type Yes} from './agree'
import {dropCode, hasCode, keepCode, PREFIX, readCode} from './code'
import {BY_HAND, hasAgreedCode, hasNews, hasPlace, idOf, isKnown, isOwn, isThere, isUntold, isWaiting, keepsCopy, knownHash, mayRunHere, MOST_UNTOLD, NOWHERE, onThere, plain, previousFor, read, shownAsEarlier, stillAnswering, toStore, UNKNOWN, untold, waitsHere, type Copy, type Kept, type Known, type PicturesAt, type Previous, type Shown} from './kept'
import {createLooks} from './looks'
import {askedAgain, asTold, isOn, isSame, isTaking, merge, switchedOff, switchedOn, timesOf, wasSwitchedOffSince} from './merge'
import {forgetOldDecisions, oldDecisions, oldKeyOf} from './oldDecisions'
import type {Runner, Wanted} from './runner'
import type {ExtensionState, StateOfOne} from './running'
import {readTaken, type Asked} from './taking'

/** One of the person's extensions in one place. `carried` is null for their own, and `rooms` where that's for, null for everywhere. */
export type Place = Pick<OwnExtension, 'id' | 'carried' | 'rooms' | 'hash'> & {isOn: boolean}

/** How long until a device tries again to get or tell something. Twice as long each time. */
const TRY_AGAIN_MS = 5000
const LONGEST_WAIT_MS = 10 * 60_000
/** One that hangs mustn't hold up the next for ever. On a slow connection, the longest code takes most of this. */
const LONGEST_MS = 60 * 60_000
const MOST_OF_NAME = 60
/** All of a room's state can be megabytes. */
const [ANSWERED_WITHIN_MS, ASK_AGAIN_MS] = [30_000, 30_000]
/** So long a yes waits to hear what the chats of their other places have. */
const LOOKED_WITHIN_MS = 5000
/** As far as a browser says. Safari and Firefox don't. */
const isCostly = () => {
  const {type, saveData} = (navigator as {connection?: {type?: string; saveData?: boolean}}).connection ?? {}
  return type === 'cellular' || saveData === true
}
/** What's shown from before isn't worth more of anybody's time. */
const PICTURES_MS = 3000
const LOST = 'The server lost this code. Someone who has it on and may change extensions here can share it again from this page.'
const CHANGED = 'This changed while you were looking. Take another look.'
type Carried = NonNullable<OwnExtension['carried']>

/**
 * The person's own extensions on this device, and what they decided about those of rooms. That counts here at once,
 * also without a connection. The account has it too, encrypted, where the server can't read it or add any. So what the
 * person agreed to on one device counts on all that follow the account's list, and each of them merges what it has with
 * what's there.
 *
 * The server can still hold a change back, or bring an older list. Merging takes care of what this device knows, and
 * something it doesn't know isn't taken from an older list. A device that follows no list yet can't tell, and asks.
 */
export const createOwn = ({userId, runner, safe, isOver}: {userId: string; runner: Runner; safe: boolean; isOver: () => boolean}) => {
  const place = `${PREFIX}own ${userId}`
  let copy = read(place)
  /** The hashes of code that the account has as a file. */
  const long = new Set(Object.keys(copy.longCode))
  let chat: (Pick<ChatApi, 'ownExtensions' | 'roomSettings'> & Asked) | null = null

  const known = new Map(Object.entries(copy.known))
  const learn = async (hash: string, source: string) => {
    const bare = asBeforeSending(source)
    known.set(hash, {name: readClaims(source).name ?? '', bare: bare === source ? hash : await hashOf(bare)} satisfies Known)
  }
  /** What messages call code that isn't on this device, by its hash. */
  const calledThere = new Map<string, string>()
  /** What the code that they have of it calls itself. Empty as long as nobody knows. */
  const nameOf = (extension: OwnExtension) => (isOwn(extension) ? extension.name : known.get(extension.hash)?.name ?? (extension.name || (calledThere.get(extension.hash) ?? '')))
  const isSameVersion = (one: string, other: string) => one === other || (known.has(one) && known.get(one)?.bare === known.get(other)?.bare)

  const keyOf = (id: string) => `own ${id}`
  const wanted = (extensions: readonly Kept[], kind: Wanted['reach']['kind']) => new Map<string, Wanted>(safe ? [] : extensions
    .filter(extension => mayRunHere(extension) && copy.code[extension.hash]).map(({id, hash, rooms}) => [keyOf(id), {address: copy.code[hash], reach: {kind, rooms}}]))
  /** What they decided last, whichever version that was about. What runs goes by this: theirs goes on while the room has one that they haven't agreed to. */
  const lastDecision = (roomId: string, extension: Pick<RoomExtension, 'id'>) => copy.extensions.find(({id}) => id === idOf(roomId, extension))
  /** What they decided about exactly this version. What's asked about goes by this. */
  const decisionOnVersion = (roomId: string, extension: Pick<RoomExtension, 'id' | 'eventId'>) => {
    const decision = lastDecision(roomId, extension)
    return decision?.carried!.eventId === extension.eventId ? decision : undefined
  }
  /** What the rooms that were opened carry. */
  const carriedBy = new Map<string, readonly RoomExtension[]>()
  /** What the server said that a room has, and which of the person's were on when it was asked (`about`, by their messages). It says nothing of any other.
   *  `nth` is the question's own number. */
  const heardOf = new Map<string, {has: readonly RoomExtension[]; about: ReadonlySet<string>; nth: number}>()
  const isHeard = ({roomId, eventId}: Carried) => heardOf.get(roomId)?.about.has(eventId) === true
  const findIn = (those: readonly RoomExtension[] | undefined, {id}: Carried) => those?.find(each => each.id === id)
  const inOpened = (carried: Carried) => findIn(carriedBy.get(carried.roomId), carried)
  const inHeard = (carried: Carried) => (isHeard(carried) ? findIn(heardOf.get(carried.roomId)!.has, carried) : undefined)
  /** Somebody removed it there. What the person decided stays, in case it comes back. Only the server's word counts for that: a room that was just opened, or
   *  left, seems to have none. */
  const isGone = (carried: Carried) => !inOpened(carried) && isHeard(carried) && !inHeard(carried)
  const isSurelyIn = (carried: Carried) => (inOpened(carried) ?? inHeard(carried)) !== undefined
  /** The ids of what the room has, also of one that's just getting another version, while it's only unknown which. Undefined for a room that wasn't opened. */
  const idsIn = (roomId: string): readonly string[] | undefined => {
    const carried = carriedBy.get(roomId)
    return carried && [...new Set([...carried.map(({id}) => id), ...(chat?.roomExtensions.replaced(roomId) ?? [])])]
  }
  /** Only about what the room still has: once that's removed there, every version of it stops. */
  const decidedIn = (roomId: string) => (idsIn(roomId) ?? []).flatMap(id => lastDecision(roomId, {id}) ?? [])
  /** The same version can have another hash, and only the code of that one may be lost here. */
  const hasItsCode = ({hash}: Pick<OwnExtension, 'hash'>) => !!copy.code[hash]
  /** The person's own of exactly this code that's on there. Then the room's one waits, or they'd have everything twice. */
  const ownThere = (roomId: string, {hash}: Pick<OwnExtension, 'hash'>) =>
    copy.extensions.find(each => isOwn(each) && isSameVersion(each.hash, hash) && mayRunHere(each) && (hasItsCode(each) || !copy.code[hash]) && (each.rooms?.includes(roomId) ?? true))
  /** Another of their own with the same code that's on in all of its places, so that it runs there once. */
  const coveredBy = (own: Kept) => copy.extensions.find(each => each !== own && isOwn(each) && isSameVersion(each.hash, own.hash) && mayRunHere(each) && (hasItsCode(each) || !hasItsCode(own))
    && (each.rooms === null ? own.rooms !== null || each.id < own.id : !!own.rooms?.length && own.rooms.every(roomId => each.rooms!.includes(roomId)) && (each.rooms.length > own.rooms.length || each.id < own.id)))
  /** The one that runs for this one of their own: itself, mostly. */
  const runsFor = (own: Kept): Kept => {
    const other = isOwn(own) && mayRunHere(own) ? coveredBy(own) : undefined
    return other ? runsFor(other) : own
  }
  /** The one that runs there for a chat's one: their own of the same code, or if the chat has that code twice, the one that may reply by itself, or the first. */
  const runsIn = (roomId: string, decision: Kept): Kept => {
    const mine = ownThere(roomId, decision)
    if (mine) return runsFor(mine)
    const alike = decidedIn(roomId).filter(each => mayRunHere(each) && isSameVersion(each.hash, decision.hash) && (hasItsCode(each) || !hasItsCode(decision)))
    return alike.find(({answers}) => answers?.rooms.includes(roomId)) ?? alike[0] ?? decision
  }
  const run = () => {
    const mine = copy.extensions.filter(each => isOwn(each) && mayRunHere(each) && hasItsCode(each) && runsFor(each) === each)
    // Two can have some chats in common, and then the first one runs there.
    const isFirst = (own: Kept, roomId: string) => mine.find(each => isSameVersion(each.hash, own.hash) && (each.rooms?.includes(roomId) ?? true)) === own
    runner.run('own', wanted(mine.map(each => ({...each, rooms: each.rooms && each.rooms.filter(roomId => isFirst(each, roomId))})), 'person'))
    for (const roomId of carriedBy.keys()) runner.run(roomId, wanted(decidedIn(roomId).filter(decision => runsIn(roomId, decision) === decision), 'room'))
    lookForTaken()
  }
  const codeOf = async (hash: string): Promise<string | null> => (copy.code[hash] ? readCode(copy.code[hash]) : null)
  /** Counts at once. Throws if it couldn't be kept for the next start, and then `keepFirst` changes nothing. */
  const set = (change: Partial<Copy>, keepFirst = false) => {
    if (isOver()) throw new Error('achat was closed meanwhile.') // and someone may have signed out
    const merged = {...copy, ...change}
    const next = {...merged, extensions: merged.extensions.map(each => ({...each, answers: stillAnswering(each)}))}
    const used = new Set(next.extensions.flatMap(each => [...(keepsCopy(each) ? [each.hash] : []), ...(each.previous ? [each.previous.hash] : [])]))
    const code = Object.fromEntries(Object.entries(next.code).filter(([hash]) => used.has(hash)))
    const named = new Set([...used, ...next.extensions.map(({hash}) => hash)])
    // Of each version of their own it's known at least where they are. Once there's another version, nothing else would say so.
    const places = Object.fromEntries([...next.extensions, ...copy.extensions].filter(each => isOwn(each) && hasPlace(each)).map(({at, hash}) => [hash, {at, hash}]))
    const pictures = Object.fromEntries(Object.entries({...places, ...next.pictures}).filter(([hash]) => used.has(hash)))
    const after: Copy = {...next, code, pictures, known: Object.fromEntries([...known].filter(([hash]) => named.has(hash))), longCode: Object.fromEntries(Object.entries(code).filter(([hash]) => long.has(hash)))}
    let failed: {why: unknown} | null = null
    try {
      localStorage.setItem(place, toStore(after))
    } catch (why) {
      if (keepFirst) throw why
      failed = {why}
    }
    const before = Object.values(copy.code)
    copy = after
    run()
    if (failed) throw failed.why
    const needed = new Set(Object.values(copy.code))
    before.filter(address => !needed.has(address)).forEach(dropCode)
  }

  const account = () => chat?.ownExtensions.list()
  /** What the account has that the person hasn't agreed to on this device. */
  const asking = (): OwnExtensionList | null => {
    const list = account()
    return list && list.id !== copy.follows?.id && list.items.some(hasAgreedCode) ? {...list, items: list.items.filter(hasAgreedCode)} : null
  }
  const inList = (list: OwnExtensionList | null, {id}: OwnExtension) => list?.items.find(each => each.id === id)
  /** What the person hasn't decided about here isn't told as if they had. With `isForNow`, it goes by what they may hear by now. */
  const isAhead = (list: OwnExtensionList | null, isForNow = false) => copy.extensions.some(extension => {
    const [says, there] = [isForNow ? tellable(list, extension) : extension, inList(list, extension)]
    return says !== null && !isSame(says, there) && !(extension.unseen && !there)
  })

  /** `seen` are those whose code the person could look at. Null if they agreed to the list before, or if there's no code
   *  in it. Then it can only say no, and isn't followed for that. */
  const takeIn = (list: OwnExtensionList, seen: ReadonlySet<string> | null = null) => {
    const {follows} = copy
    const isFollowed = follows?.id === list.id
    const isUnseen = (one: OwnExtension) => seen !== null && hasAgreedCode(one) && !seen.has(one.id)
    const isOld = isFollowed && list.revision < follows.revision
    const known = copy.extensions.map((mine): Kept => {
      const theirs = list.items.find(({id}) => id === mine.id)
      const both = theirs ? merge(mine, theirs) : mine
      const isNew = both.hash !== mine.hash
      const wasShown = !!seen?.has(mine.id) && both.hash === theirs?.hash
      // Other code doesn't make up for not having looked. The server could show one old list after the other.
      const previous = both.removed ? null : previousFor(mine, both)
      return {
        ...both, // Nor by what came to another one without asking, while it's stuck here.
        stuck: isNew ? both.hash !== '' && (both.hash === mine.stuckIn || (mine.stuck && isUntold(both))) : mine.stuck, stuckIn: mine.stuckIn,
        unseen: !wasShown && hasAgreedCode(both) && (mine.unseen || (isNew && (isOld || isUnseen(both)))), answers: wasSwitchedOffSince(mine, both) ? null : mine.answers,
        // This device can hear at once that it was switched off and that there's other code.
        previous: previous && isNew && wasSwitchedOffSince(mine, both) ? {...previous, wasOff: true} : previous,
        // An achat that doesn't know of versions saves none, nor that one came. So it isn't known whether anybody has looked at this.
        waits: isNew && ((isUntold(both) && !isTaking(both)) || (both.carried && !both.version && (mine.version || isWaiting(mine)))) ? both.hash : mine.waits,
      }
    })
    // One in an older list that this device doesn't know is from another device that hadn't heard of the newer one, unless
    // the server made that list up from old ones. So it's kept, but the person decides.
    const more = list.items.filter(({id}) => !copy.extensions.some(mine => mine.id === id)).map((theirs): Kept => ({...theirs, stuck: false, stuckIn: null, unseen: isUnseen(theirs) || (isOld && isThere(theirs)), answers: null, previous: null, waits: null}))
    const next = {follows: isOld || (seen === null && !isFollowed) ? follows : {id: list.id, revision: list.revision}, extensions: withOffsOfChats([...known, ...more], nameOf, true)}
    if (JSON.stringify(next) !== JSON.stringify({follows, extensions: copy.extensions})) set(next)
  }

  /** There from before a large fetch that nobody asked for until it has worked: a device that had no room, or that ended achat over it, would do the same at each
   *  start. Then it waits for a press. */
  const noteOf = (hash: string) => `${PREFIX}large ${hash}`
  const addCopy = (hash: string, address: string) => {
    if (isOver() || copy.code[hash]) return
    set({code: {...copy.code, [hash]: address}})
    localStorage.removeItem(noteOf(hash))
  }
  /** Keeps a copy of the code only if `take` takes it over, which gets `check` as it was given. */
  const withCopy = async (source: string, take: (hash: string, address: string, check: () => void) => void | Promise<void>, check = () => {}) => {
    const {hash, address} = await keepCode(source)
    if (isLong(source)) long.add(hash)
    try {
      await learn(hash, source)
      await take(hash, address, check)
    } finally {
      if (copy.code[hash] !== address) dropCode(address)
    }
  }

  /** What was here before achat kept that. */
  const learnAll = async () => {
    for (const hash of Object.keys(copy.code)) {
      const source = known.has(hash) ? null : await codeOf(hash)
      if (source !== null) await learn(hash, source)
    }
    if (!isOver() && Object.keys(copy.code).some(hash => known.has(hash) && !(hash in copy.known))) set({})
  }

  let looked = false
  /** The browser can lose one part of its storage and keep another. */
  const dropLost = async () => {
    const kept = await Promise.all(Object.entries(copy.code).map(async ([hash, address]) => [hash, address, await hasCode(address)] as const))
    const lost = kept.filter(([hash, address, isHere]) => !isHere && copy.code[hash] === address).map(([hash]) => hash)
    if (lost.length) set({code: Object.fromEntries(Object.entries(copy.code).filter(([hash]) => !lost.includes(hash)))})
  }
  /** Where the account surely has the code, as far as this device has found out since achat started. The list can take a moment to say so. */
  const saved = new Set<string>()
  /** A version of their own that the account isn't known to have, whether or not it's still here. Its list never names code that isn't there. */
  const isNewHere = (list: OwnExtensionList | null, extension: Kept) =>
    isOwn(extension) && hasPlace(extension) && !saved.has(extension.at) && inList(list, extension)?.at !== extension.at
  /** What the others may hear of one by now. Until the code of a new version is in the account, that's the version before. But off is off at once. */
  const tellable = (list: OwnExtensionList | null, extension: Kept): OwnExtension | null => {
    // With a yes for all places, a chat's one waits as well. Otherwise it would go off on the others before theirs is there in its place, or they'd have two.
    const {carried} = extension
    const waitsFor = !carried ? [] : copy.extensions.filter(each => isNewHere(list, each) && isOn(each) && isSameName(each.name, nameOf(extension)))
    if (!isNewHere(list, extension) && !waitsFor.length) return plain(extension)
    const before = inList(list, extension)
    const isReplaced = waitsFor.some(({rooms}) => rooms?.includes(carried!.roomId) ?? true)
    if (!before) return null
    // What's said of the version that the others have can't wait: a new one could come there unseen.
    const isSameThere = carried !== null && before.hash === extension.hash && before.carried?.eventId === carried.eventId
    return {...(isSameThere ? plain(extension) : {...before, ...(extension.asks && {asks: extension.asks})}), offs: isOn(extension) || isReplaced ? before.offs : extension.offs}
  }

  /** What can take minutes, one after the other. Whatever is decided meanwhile doesn't wait for it. */
  let queue = Promise.resolve()
  const queued = new Set<string>()
  const goOnLater = (what: string, work: (signal: AbortSignal) => Promise<void>) => {
    if (queued.has(what)) return
    queued.add(what)
    queue = queue.then(async () => {
      const over = new AbortController()
      if (!isOver()) await within(LONGEST_MS, work(over.signal), 'That took too long.').catch(error => console.warn('The code of an extension couldn’t be looked after', error))
      over.abort()
      queued.delete(what)
    })
  }
  /** Noted before, so that it goes at the next start if nothing names it by then. */
  const saveAt = async ({save}: ChatApi['ownExtensions'], at: string, source: string, signal?: AbortSignal, pictures?: readonly ExtensionPicture[]) => {
    try {
      if (!copy.leftOver.includes(at)) set({leftOver: [...copy.leftOver, at]})
    } catch (error) {
      console.warn('Where code goes couldn’t be noted', error)
    }
    tried.add(at)
    try {
      await save(at, source, {signal}, pictures)
    } catch (error) {
      if (error instanceof Refused) refused.add(at)
      throw error
    }
    saved.add(at)
  }
  /** Where this device has put code since achat started, or tried to, and what the server will never take. */
  const [tried, refused] = [new Set<string>(), new Set<string>()]
  /** Otherwise it's for the next start, or the next news. */
  const mayGoByItself = (source: string) => !isCostly() || sizeOf(source) <= LARGE
  /** Asks the account for them, and keeps what it says. Null if it has none of that code there. */
  const askForPictures = async (own: ChatApi['ownExtensions'], of: string, where: PicturesAt): Promise<readonly ExtensionPicture[] | null> => {
    const found = await own.pictures(where)
    const shown = found && where.isEarlier ? asEarlier(found) : found
    if (isOver() || copy.pictures[of] !== where) return shown
    const others = Object.fromEntries(Object.entries(copy.pictures).filter(([hash]) => hash !== of))
    const isOnItsWay = copy.extensions.some(({at}) => at === where.at)
    try {
      if (found && shown) set({pictures: {...others, [where.hash]: found, [of]: shown}})
      else if (!isOnItsWay) set({pictures: others})
    } catch (error) {
      console.warn('Which pictures an extension has couldn’t be kept', error)
    }
    return shown
  }
  /** Before anything is saved or forgotten there: what this device hasn't asked for by then is lost. */
  const learnPictures = async (own: ChatApi['ownExtensions']) => {
    const unknown = Object.entries(copy.pictures).flatMap(([hash, shown]) => (isKnown(shown) ? [] : [askForPictures(own, hash, shown)]))
    if (unknown.length) await within(PICTURES_MS, Promise.all(unknown), 'That took too long.').catch(error => console.warn('Which pictures an extension has isn’t known yet', error))
  }
  /** Only what the account confirms counts as there. Without a copy here, nothing can be done. */
  const secure = async (own: ChatApi['ownExtensions'], {at, hash}: Kept, isKept: boolean, mayGo: (source: string) => boolean, signal?: AbortSignal) => {
    if (isKept) return void saved.add(at)
    const source = await codeOf(hash)
    if (source === null || !mayGo(source)) return
    const pictures = copy.pictures[hash]
    const isThere = pictures && isKnown(pictures)
    if (pictures && !isThere && pictures.at !== at) throw new Error('Which pictures it has isn’t known yet.') // the others would take it for none
    await saveAt(own, at, source, signal, isThere ? pictures : undefined)
  }
  /** Where the code of a conversation's ones is by now, until the list says so. It counts as a change, as every achat has it, and would weigh as much as what
   *  another device decides meanwhile. So it's put in only with the newest list at hand. */
  const places = new Map<string, {hash: string; at: string}>()
  const putPlacesIn = () => {
    const isSo = (each: Kept) => !each.at && mayRunHere(each) && places.get(each.id)?.hash === each.hash
    if (copy.extensions.some(isSo)) set({extensions: copy.extensions.map(each => (isSo(each) ? {...each, at: places.get(each.id)!.at, changes: each.changes + 1} : each))})
    places.clear()
  }
  const isStillThere = ({id, at}: Kept) => copy.extensions.some(each => each.id === id && each.at === at)
  /** Puts new code of their own into the account. What fails is tried again, and holds up nothing else. */
  const saveNew = async (own: ChatApi['ownExtensions'], list: OwnExtensionList | null) => {
    for (const extension of copy.extensions.filter(each => isNewHere(list, each))) {
      const {hash, at} = extension
      const work = async (signal?: AbortSignal) => {
        if (!isStillThere(extension) || refused.has(at)) return
        // It can have got there without this device hearing of it.
        // And they want it there, but not again and again.
        await secure(own, extension, await own.isKept({at, hash}).catch(() => false), source => !tried.has(at) || mayGoByItself(source), signal)
      }
      if (!copy.longCode[hash]) await work().catch(error => console.warn('The code of an extension couldn’t be saved', error))
      else goOnLater(at, async signal => {
        await work(signal)
        if (!isOver() && saved.has(at)) void sync() // or it would go round and round with what the server won't take
      })
    }
  }
  /** Conversations' extensions whose code this device copies into the account, if it's long: those that were turned on here, or were there when achat
   *  started. With all others, each open device would upload its own. */
  const toCopy = new Set<string>()
  /** Looks after what the account should have: another device can have taken code away without knowing that it's needed, and a server can lose files. */
  const lookAfter = (own: ChatApi['ownExtensions'], list: OwnExtensionList | null) => {
    for (const extension of copy.extensions.filter(each => copy.code[each.hash] && isThere(each))) {
      const {id, hash, at} = extension
      if (at && !saved.has(at) && !isNewHere(list, extension)) goOnLater(at, async signal => {
        if (!isStillThere(extension) || refused.has(at)) return
        // Without an answer it may be there, and is asked about again with the next news.
        await secure(own, extension, await own.isKept({at, hash}), mayGoByItself, signal)
      })
      // The list names a place only once the code is there. Until then the others have it from the conversation.
      if (!at && toCopy.has(id) && copy.longCode[hash] && mayRunHere(extension)) goOnLater(`${id} ${hash}`, async signal => {
        const [source, place] = [await codeOf(hash), crypto.randomUUID()]
        const isSo = () => copy.extensions.some(each => each.id === id && each.hash === hash && !each.at && mayRunHere(each))
        if (source === null || !isSo() || !mayGoByItself(source)) return
        await saveAt(own, place, source, signal)
        places.set(id, {hash, at: place})
        if (!isOver()) void sync()
      })
    }
  }
  const tell = async (own: ChatApi['ownExtensions'], list: OwnExtensionList | null) => {
    let told: OwnExtensionList | null = null
    await own.update(now => {
      told = null
      const isOurs = now?.id === copy.follows?.id
      if (isOver() || (now && !isOurs && now.items.some(hasAgreedCode))) return null // to be asked about first
      const isNewest = isOurs && now !== null && now.revision >= copy.follows!.revision
      if (now) takeIn(now)
      putPlacesIn()
      if (!isAhead(now, true)) return null
      // Not the id of a list that nobody agreed to here, though it's empty: an older one with that id may have things in it.
      // Kept before it's sent: if achat is closed before the answer, this device would ask about its own list, and tell nobody
      // what's decided here.
      if (!copy.follows) {
        try {
          set({follows: {id: crypto.randomUUID(), revision: 0}})
        } catch (error) {
          console.warn('Whose list this is couldn’t be kept', error) // it counts until achat is closed, and an off has to get out now
        }
      }
      const {id, revision} = copy.follows!
      return told = {id, revision: Math.max(isOurs && now ? now.revision : 0, revision) + 1, items: copy.extensions.filter(extension => !extension.unseen || (isNewest && inList(now, extension))).flatMap(extension => tellable(now, extension) ?? [])}
    })
    const now = told as OwnExtensionList | null
    if (!now) return
    set({follows: {id: now.id, revision: now.revision}, leftOver: [...new Set([...copy.leftOver, ...list?.items.filter(hasPlace).map(({at}) => at) ?? []])]})
  }
  const clearUp = async (own: ChatApi['ownExtensions'], list: OwnExtensionList | null) => {
    if (!copy.leftOver.length) return
    const used = new Set([...copy.extensions, ...list?.items ?? []].filter(isThere).map(({at}) => at))
    const toAsk = new Set(Object.values(copy.pictures).flatMap(shown => (isKnown(shown) ? [] : [shown.at])))
    const leftOver = copy.leftOver.filter(at => !used.has(at))
    for (const at of leftOver) if (!toAsk.has(at)) await own.forget(at)
    set({leftOver: leftOver.filter(at => toAsk.has(at))})
  }

  /** From the account if that has it, or from the room, if it's still what the person agreed to. */
  const loadCarried = async ({roomExtensions, ownExtensions}: Pick<ChatApi, 'roomExtensions' | 'ownExtensions'>, {carried, hash, at}: Pick<OwnExtension, 'carried' | 'hash' | 'at'>, following?: Fetching) => {
    const own = at ? await ownExtensions.load({at, hash}, following).catch((why: unknown) => {
      if (why instanceof Larger || following?.signal?.aborted) throw why
      return null
    }) : null
    if (own !== null) return own
    const {source} = await roomExtensions.load(carried!.roomId, {...carried!, addedBy: ''}, following)
    if (await hashOf(source) !== hash) throw new Error('The server’s code isn’t what you turned on.')
    return source
  }
  /** What was turned on elsewhere, or lost here, in the rooms that were opened. */
  const missingInRooms = () => [...carriedBy.keys()].flatMap(decidedIn).filter(decision => mayRunHere(decision) && !copy.code[decision.hash])
  const missing = () => copy.extensions.filter(extension => isOwn(extension) && isThere(extension) && !copy.code[extension.hash])
  /** By hash: code that the server had as a file, and lost. It comes back once another device that has it is opened (`lookAfter`). */
  const lostThere = new Set<string>()
  /** What this device had no room for, or the server has something else for. It isn't fetched again and again. */
  const givenUp = new Set<string>()
  /** By decision and code: for another version, nothing waits until the one before is here. */
  const fetching = new Map<string, Promise<void>>()
  /** Nothing waits for it, because a server can take its time, and code can be long. An off has to get to the other devices. Large ones come one after the
   *  other, and not by themselves over a phone's own connection. */
  const fetchMissing = (from: Pick<ChatApi, 'roomExtensions' | 'ownExtensions'>) => [...missing(), ...missingInRooms()].filter(({id, hash}) => !fetching.has(`${id} ${hash}`) && !givenUp.has(hash)).forEach(extension => {
    const {id, hash} = extension
    const what = `${id} ${hash}`
    const get = async (following: Fetching) => {
      const source = await (isOwn(extension) ? from.ownExtensions.load(extension, following) : loadCarried(from, extension, following))
      lostThere.delete(hash)
      await withCopy(source, addCopy).catch(error => {
        givenUp.add(hash)
        throw error
      })
    }
    const failed = (error: unknown) => {
      if (error instanceof Gone) lostThere.add(hash)
      if (error instanceof Another) givenUp.add(hash)
      console.warn('The code of an extension couldn’t be fetched', error)
    }
    fetching.set(what, get({most: LARGE}).catch(error => {
      if (!(error instanceof Larger)) failed(error)
      else if (mayRunHere(extension) && !isCostly() && !safe && localStorage.getItem(noteOf(hash)) === null) goOnLater(`get ${hash}`, async signal => {
        if (copy.code[hash]) return
        localStorage.setItem(noteOf(hash), '1')
        let hasCome = false
        await get({signal, onProgress: bytes => { hasCome ||= bytes > 0 }}).catch(why => {
          if (!hasCome && !isOver()) localStorage.removeItem(noteOf(hash)) // it cost nothing
          failed(why)
        })
      })
    }).finally(() => fetching.delete(what)))
  })
  const stateWithout = (hash: string): StateOfOne => ({kind: lostThere.has(hash) ? 'lost' : 'missing'})

  let waits = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let going: Promise<void> | null = null
  let again = false
  const once = async () => {
    const own = chat?.ownExtensions
    const list = account()
    if (!own || list === undefined || asking() || isOver()) return
    if (list) takeIn(list)
    hasHeard = true
    lookForTaken()
    await learnPictures(own)
    if (!looked) {
      looked = true
      await dropLost()
      await clearUp(own, list)
      copy.extensions.forEach(({id}) => toCopy.add(id))
    }
    await saveNew(own, list)
    if (places.size || isAhead(list, true)) await tell(own, list)
    lookAfter(own, list)
  }
  /** Brings this device and the account to the same, one time after the other. */
  const sync = (): Promise<void> => {
    if (going) {
      again = true
      return going
    }
    clearTimeout(timer)
    going = once().catch(error => console.warn('Your extensions couldn’t be brought up to date', error)).then(() => {
      going = null
      if (isOver() || !chat) return
      if (again) {
        again = false
        return sync()
      }
      fetchMissing(chat)
      const isTold = account() === undefined || asking() || (!missing().length && !isAhead(account()!))
      if (isTold && !missingInRooms().length) waits = 0
      else timer = setTimeout(() => void sync(), Math.min(TRY_AGAIN_MS * 2 ** waits++, LONGEST_WAIT_MS))
    })
    return going
  }

  /** With those rooms where the person has just decided what's on. */
  const withToTell = (extensions: readonly Kept[]): Pick<Copy, 'extensions' | 'toTell'> => {
    const before = new Map(copy.extensions.map(each => [each.id, each]))
    return {extensions, toTell: [...new Set([...copy.toTell, ...extensions.flatMap(each => (onThere(each) !== onThere(before.get(each.id)) ? [each.carried!.roomId] : []))])]}
  }
  /** `isByHand` unless it came by itself. */
  interface How {keepFirst?: boolean; yes?: Yes; pictures?: Copy['pictures']; isByHand?: boolean}
  const decideAll = (make: () => readonly Kept[], id: string | null, code: Record<string, string>, {keepFirst = false, yes, pictures, isByHand = true}: How) => {
    waits = 0
    try {
      const all = make()
      const extensions = withOffsOfChats(yes ? inAllPlaces(all, yes, id) : all, nameOf, false)
      if (keepFirst) checkLength(extensions.map(plain))
      set({code: {...copy.code, ...code}, pictures: {...copy.pictures, ...pictures}, ...(isByHand ? withToTell(extensions) : {extensions})}, keepFirst)
    } finally {
      void sync()
    }
  }
  /** What the person decides counts here at once. The other devices hear of it when they can. With `yes` it's for all places where they have one
   *  with that name, in the same step. */
  const decide = (id: string, change: (now: Kept) => Partial<Kept>, code: Record<string, string> = {}, options: How = {}) => {
    const known = copy.extensions.find(each => each.id === id)
    const now = known ?? {id, ...UNKNOWN}
    decideAll(() => {
      const after = {...now, ...change(now)}
      return known ? copy.extensions.map(each => (each.id === id ? after : each)) : [...copy.extensions, after]
    }, id, code, options)
  }
  const on = (now: Kept) => ({offs: switchedOn(now)})
  /** Also if it's off already: someone may have turned it on elsewhere, and that can come later. */
  const off = (now: Kept) => ({offs: switchedOff(now, copy.device), ...(now.kept && {kept: undefined, changes: now.changes + 1})})
  /** Counted, and also gone from the content: an achat that doesn't know of the count keeps that. */
  const askingAgain = (now: Kept): Partial<Kept> => ({asks: askedAgain(now, copy.device), ...(now.takes && {takes: null, changes: now.changes + 1})})
  const gone = (now: Kept) => ({name: '', from: null, hash: '', at: '', rooms: null, removed: true, previous: null, changes: now.changes + 1, ...off(now)})

  const isAmong = (shown: readonly CameVersion[]) => ({version}: CameVersion) => shown.some(each => each.version === version)
  /** Once they've been told of these. */
  const toldOf = (now: Kept, shown: (version: CameVersion) => boolean = () => true): Partial<Kept> => {
    const came = now.came?.map(each => (!each.told && shown(each) ? asTold(each) : each))
    return {came, previous: hasNews({came}) || isOwn(now) ? now.previous : null}
  }

  /** Whether the account's list was there since achat started. Before that, somebody may have said on another device that new versions ask. */
  let hasHeard = false
  const hasVersion = (roomId: string, {id, eventId}: RoomExtension) => !!carriedBy.get(roomId)?.some(each => each.id === id && each.eventId === eventId)
  /** Whether they have one with this name in another place, too. Then a new version would bring code that they haven't seen there, or they'd have two. With
   *  `isSure` only what's surely there. */
  const isElsewhere = (decision: Kept, isSure: boolean, name = nameOf(decision)) => copy.extensions.some(each => each.id !== decision.id && isSameName(nameOf(each), name)
    && (each.carried ? isOn(each) && hasAgreedCode(each) && (isSure ? isSurelyIn(each.carried) : !isGone(each.carried)) : isThere(each)))
  /** Whether the next version of this needn't ask, as far as that depends on what was decided. */
  const mayTake = (decision: Kept): decision is Kept & Required<Pick<Kept, 'takes' | 'version'>> => isTaking(decision) && !isElsewhere(decision, false) && mayRunHere(decision) && !!decision.version && untold(decision).length < MOST_UNTOLD
  /** What the account has by now, asked of the server. Rejects if that can't be known. */
  const hearNewest = async () => {
    let isOurs = false
    await chat!.ownExtensions.update(now => {
      isOurs = now !== null && now.id === copy.follows?.id && now.revision >= copy.follows.revision
      if (isOurs && !isOver()) takeIn(now!)
      return null
    })
    if (!isOurs) throw new Error('What was decided on other devices isn’t known.')
  }
  const take = async (roomId: string, extension: RoomExtension, before: Kept, isLate: () => boolean) => {
    if (!mayTake(before)) return
    const {people} = before.takes!
    const code = await readTaken(chat!, roomId, extension, {people, version: before.version})
    if (!code) return
    // To say what changed. It isn't here if the conversation wasn't opened on this device since that was turned on elsewhere.
    if (!copy.code[before.hash]) await loadCarried(chat!, before, {most: LARGE}).then(source => withCopy(source, addCopy)).catch(() => {})
    await hearNewest()
    const itsName = readClaims(code.source).name ?? ''
    await withCopy(code.source, (hash, address) => {
      const now = lastDecision(roomId, extension)
      const isSo = !!now && !isLate() && mayTake(now) && now.version === before.version && now.takes!.people.includes(code.writer.id) && hasVersion(roomId, extension) && !isElsewhere(now, false, itsName)
      // Decided meanwhile, or there's another one by now. Or it came before and they went back from it: its mark says that they know it.
      // Or achat got stuck in it here.
      if (!isSo || now.came?.some(each => each.version === code.version) || now.stuckIn === hash) return
      const {id, eventId} = extension
      const [by, name] = [code.writer.id, beginningOf(code.writtenBy, MOST_OF_NAME)]
      const next = {name: itsName, carried: {roomId, id, eventId}, hash, at: '', version: code.version, came: [...now.came ?? [], {version: code.version, eventId, nth: now.changes + 1, hash, by, name}], from: {id: by, name, isChanged: false, isSure: true}, changes: now.changes + 1}
      toCopy.add(now.id)
      decide(now.id, () => ({...next, previous: previousFor(now, next)}), {[hash]: address}, {keepFirst: true, isByHand: false})
    })
  }
  const onInRooms = () => copy.extensions.flatMap(extension => (extension.carried && isOn(extension) && hasAgreedCode(extension) ? [extension.carried] : []))
  /** One question at a time for each room: many messages can want to know the same. */
  const lookingIn = new Map<string, Promise<void>>()
  /** When a question failed, by room. */
  const failedAt = new Map<string, number>()
  /** Somebody wanted to know before there was a chat to ask: a page's effects run before those of what's around it. */
  const toLookIn = new Set<string>()
  let asked = 0
  const ask = async ({roomExtensions}: Asked, roomId: string) => {
    const about = new Set(onInRooms().filter(carried => carried.roomId === roomId).map(({eventId}) => eventId))
    const nth = ++asked
    const has = await roomExtensions.ask(roomId)
    // A slow answer can come after that to a later question, which knows better.
    if (isOver() || nth < (heardOf.get(roomId)?.nth ?? 0)) return
    heardOf.set(roomId, {has, about, nth})
    run()
  }
  const lookIn = async (roomId: string): Promise<void> => {
    if (!chat) return void toLookIn.add(roomId)
    // An answer that comes too late for whoever waits counts all the same.
    const looking = lookingIn.get(roomId) ?? within(ANSWERED_WITHIN_MS, ask(chat, roomId), 'The server doesn’t answer.').then(() => void failedAt.delete(roomId), error => {
      console.warn('What a conversation has couldn’t be found out', error)
      failedAt.set(roomId, performance.now())
    }).finally(() => lookingIn.delete(roomId))
    lookingIn.set(roomId, looking)
    return looking
  }
  /** An open room tells by itself what it has. What it seems to have lost, the server has to confirm. */
  const isUnknown = (carried: Carried) => !inOpened(carried) && (!isHeard(carried) || (carriedBy.has(carried.roomId) && inHeard(carried) !== undefined))
  const hasJustFailed = ({roomId}: Pick<Carried, 'roomId'>) => performance.now() - (failedAt.get(roomId) ?? -Infinity) < ASK_AGAIN_MS
  /** Asks about those that are on and that nobody knows of. */
  const lookWhere = async (isMeant: (carried: Carried) => boolean): Promise<void> => {
    await Promise.all([...new Set(onInRooms().filter(carried => isUnknown(carried) && isMeant(carried)).map(({roomId}) => roomId))].map(lookIn))
  }
  const looks = createLooks(() => { if (!isOver()) run() })
  /** Looks at each new version that needn't ask, in the rooms that were opened. If it isn't certain, it asks. */
  const lookForTaken = () => {
    if (safe || !chat || !hasHeard || isOver()) return
    const taking = copy.extensions.filter(each => each.carried && isTaking(each))
    const isEnded = (each: Kept) => taking.includes(each) && isElsewhere(each, true)
    if (taking.some(isEnded)) {
      try {
        set({extensions: copy.extensions.map(each => (isEnded(each) ? {...each, asks: askedAgain(each, copy.device)} : each))})
      } catch (error) {
        console.warn('That an extension has to ask again couldn’t be kept', error) // it counts until achat is closed
      }
      return void sync()
    }
    for (const each of taking) if (isElsewhere(each, false)) void lookWhere(({roomId, id}) => isSameName(nameOf(lastDecision(roomId, {id})!), nameOf(each)) && !hasJustFailed({roomId}))
    for (const [roomId, carried] of carriedBy) for (const extension of carried) {
      const decision = lastDecision(roomId, extension)
      if (!decision || [decision.carried!.eventId, decision.kept].includes(extension.eventId) || !mayTake(decision)) continue
      looks.start(decision.id, extension.eventId, decision.version, isLate => take(roomId, extension, decision, isLate))
    }
  }

  /** Where one may answer now. Not where anyone can come in by now, unless the person was told so. */
  const answersIn = (id: string): readonly string[] => {
    const {rooms = NOWHERE, open = NOWHERE} = copy.extensions.find(each => each.id === id)?.answers ?? {}
    return rooms.filter(roomId => open.includes(roomId) || chat?.roomSettings.isOpenToAll(roomId) === false)
  }
  /** For good, though it may be closed again later: whoever came in meanwhile is still there. */
  const endWhereOpened = () => {
    const isOpened = ({open}: NonNullable<Kept['answers']>, roomId: string) => !open.includes(roomId) && chat?.roomSettings.isOpenToAll(roomId) === true
    if (!copy.extensions.some(({answers}) => answers?.rooms.some(roomId => isOpened(answers, roomId)))) return
    try {
      set({extensions: copy.extensions.map(each => {
        const rooms = each.answers?.rooms.filter(roomId => !isOpened(each.answers!, roomId)) ?? []
        return {...each, answers: each.answers && rooms.length ? {...each.answers, rooms} : null}
      })})
    } catch (error) {
      console.warn('Where an extension may not answer any more couldn’t be kept', error) // it counts until achat is closed
    }
  }

  const old = oldDecisions(userId).filter(({roomId, id}) => !lastDecision(roomId, {id}))
  try {
    if (old.length) set({
      extensions: [...copy.extensions, ...old.map(({roomId, id, eventId, hash, address, stuck}): Kept => ({
        ...UNKNOWN, id: idOf(roomId, {id}), carried: {roomId, id, eventId}, hash, rooms: [roomId], changes: 1, offs: address !== null || stuck ? {} : switchedOff(UNKNOWN, copy.device), stuck,
      }))],
      code: {...copy.code, ...Object.fromEntries(old.flatMap(({hash, address}) => (address ? [[hash, address]] : [])))},
    })
    old.forEach(({address}) => { if (address && !Object.values(copy.code).includes(address)) dropCode(address) }) // two rooms can have the same code
    forgetOldDecisions(userId)
  } catch (error) {
    console.warn('What was decided about extensions couldn’t be moved', error) // at the next start
  }

  const learning = learnAll().catch(error => console.warn('The names of extensions couldn’t be read', error))

  /** All that they have with this name, without what a chat surely has no more. */
  const named = (name: string) => copy.extensions.filter(each => hasAgreedCode(each) && isSameName(nameOf(each), name) && !(each.carried && isGone(each.carried)))
  /** One that's on in a chat, and neither the list nor any code here says what it's called. */
  const isNameless = (each: Kept) => !!each.carried && isOn(each) && hasAgreedCode(each) && nameOf(each) === ''
  /** For a yes that has to wait for the chats: afterwards, this throws if they said no to it meanwhile, here or on another device. */
  const sinceNow = (id: string, before: OwnExtension = copy.extensions.find(each => each.id === id) ?? {id, ...UNKNOWN}) => () => {
    const now = copy.extensions.find(each => each.id === id)
    if (now && (wasSwitchedOffSince(before, now) || (now.kept && now.kept !== before.kept))) throw new Error(CHANGED)
  }
  /** A yes to this code for all places, with what the chats of the others have by now. `id` is where they said it, and `except` one that isn't touched. */
  const forAll = async ({name, hash, from, at, posted}: Pick<Yes, 'name' | 'hash' | 'from' | 'at' | 'posted'>, id: string | null, except?: string): Promise<Yes> => {
    const [asking, same] = [chat, new Map<string, {eventId: string; version: string}>()]
    const look = async ({roomExtensions}: Asked, each: Kept) => {
      const {carried, hash: its} = each as Kept & {carried: Carried}
      if (isNameless(each)) await roomExtensions.look(carried.roomId, {...carried, addedBy: ''}).then(about => { if (about.hash === its) calledThere.set(its, about.name ?? '') })
      if (!isSameName(nameOf(each), name)) return
      if (!inOpened(carried)) await lookIn(carried.roomId)
      const now = inOpened(carried) ?? inHeard(carried)
      const about = now && await roomExtensions.look(carried.roomId, now)
      if (about?.hash === hash) same.set(idOf(carried.roomId, carried), {eventId: now!.eventId, version: about.version})
    }
    const lookAtAll = async () => {
      await learning
      if (asking) await Promise.allSettled(copy.extensions.filter(each => each.carried && each.id !== id && each.id !== except && isOn(each) && hasAgreedCode(each) && !isSameVersion(each.hash, hash)).map(each => look(asking, each)))
    }
    await within(LOOKED_WITHIN_MS, lookAtAll(), 'The server doesn’t answer.').catch(() => {}) // then theirs takes the place of what's there
    const there = (carried: Carried): There => {
      const [now, found] = [inOpened(carried) ?? inHeard(carried), same.get(idOf(carried.roomId, carried))]
      if (now) return found?.eventId === now.eventId ? {is: 'same', extension: now, version: found.version} : {is: 'other'}
      if (idsIn(carried.roomId)?.includes(carried.id)) return {is: 'other'}
      // The page for all places says that theirs is another one from now on, also where nobody can be asked.
      return {is: isGone(carried) ? 'gone' : posted ? 'other' : 'unknown'}
    }
    posted?.forEach(({roomId, extension}) => toCopy.add(idOf(roomId, extension)))
    return {name, hash, from, at, there, posted, device: copy.device, isSame: other => isSameVersion(other, hash), isNamed: each => each.id !== except && isSameName(nameOf(each), name), nameOf}
  }
  /** Something that they say of one that they have, about the version that it has. If they have another one elsewhere, that's a yes to this one there, too. At once
   *  if not. */
  const decideForAll = (id: string, change: (now: Kept) => Partial<Kept>): void | Promise<void> => {
    const one = copy.extensions.find(each => each.id === id)
    const isOther = (each: Kept) => hasAgreedCode(each) && !isSameVersion(each.hash, one!.hash) && (isSameName(nameOf(each), nameOf(one!)) || isNameless(each))
    if (!one || !copy.extensions.some(isOther)) return decide(id, change)
    change(one) // if it can't be, that's said at once
    const about = {name: nameOf(one), hash: one.hash, from: one.from, at: isOwn(one) ? one.at : crypto.randomUUID()}
    const checkPress = sinceNow(id)
    return Promise.all([forAll(about, id), picturesThere(one)]).then(([yes, pictures]) => decide(id, now => {
      checkPress()
      if (now.hash !== one.hash) throw new Error(CHANGED)
      return change(now)
    }, {}, {keepFirst: true, yes, pictures: shownFor(about, id, pictures)}))
  }

  /** From the account where this device doesn't know. That says so if it can't be asked. */
  const picturesOf = async ({at, hash}: Pick<OwnExtension, 'at' | 'hash'>): Promise<readonly ExtensionPicture[]> => {
    const shown = copy.pictures[hash] ?? {at, hash}
    return isKnown(shown) ? shown : shown.at && chat ? await askForPictures(chat.ownExtensions, hash, shown) ?? [] : []
  }
  /** Whether those of the version before may stay with one that comes without any: they'd pass for what the author of this one shows. */
  const keepsPictures = (before: OwnExtension['from'], now: OwnExtension['from']) => !now || now.id === userId || now.id === before?.id
  /** For a version without any: those of the one before it. */
  const earlierOf = (before: Kept | undefined, from: OwnExtension['from']): Shown | undefined => {
    const shown = before && keepsPictures(before.from, from) ? copy.pictures[before.hash] ?? (hasPlace(before) ? {at: before.at, hash: before.hash} : undefined) : undefined
    return shown && shownAsEarlier(shown)
  }
  /** What a yes to this code brings to each of their own that gets it. Without any, those of the ones before stay, first of the one where they said it (`id`). */
  const shownFor = ({name, hash, from}: Pick<Yes, 'name' | 'hash' | 'from'>, id: string | null, pictures?: Shown): Copy['pictures'] => {
    const before = [...copy.extensions.filter(each => each.id === id), ...named(name)].filter(isOwn)
    const shown = pictures ?? copy.pictures[hash] ?? before.map(each => earlierOf(each, from)).find(those => those && (!isKnown(those) || those.length > 0))
    return shown ? {[hash]: shown} : {}
  }
  /** What the message of a chat's one shows. Their own doesn't need to ask. */
  const picturesThere = async ({carried, hash}: Kept): Promise<readonly ExtensionPicture[] | undefined> => {
    if (!carried || !chat) return undefined
    const about = await within(LOOKED_WITHIN_MS, chat.roomExtensions.look(carried.roomId, {...carried, addedBy: ''}), 'The server doesn’t answer.').catch(() => null)
    return about?.hash === hash ? about.pictures : undefined
  }

  /** Throws what would keep this code from being added, before it's sent to anybody. `chats` are those that will have it, by the ids there. */
  const mayAdd = async ({name, source, from}: {name: string; source: string; from: OwnExtension['from']}, chats: readonly {roomId: string; id: string}[]) => {
    checkLength(source)
    const at = crypto.randomUUID()
    const one = {id: at, carried: null, name, from, hash: '0'.repeat(64), at, rooms: null, removed: false, changes: 1, offs: {}}
    const more = chats.filter(({roomId, id}) => !copy.extensions.some(each => each.id === idOf(roomId, {id})))
    checkLength([...copy.extensions.map(plain), one, ...more.map(({roomId, id}) => ({...one, id: idOf(roomId, {id}), carried: {roomId, id, eventId: at}, rooms: [roomId]}))])
    await withCopy(source, () => {})
  }

  /** `source` is what the person was shown, now or when they agreed to it before. With `id`, it's a new version of that one,
   *  as it was on the screen (`onto`): another device can have removed it or changed where it counts. With `isOff`, it's there but
   *  doesn't run. It's a yes for all places where they have one with this name.
   *  Without `pictures`, those of the one before stay, as what they are, if they may (`keepsPictures`). `posted` are chats that they've sent this version to. */
  const put = async ({name, source, rooms, from = null, isOff = false, pictures, posted}: {name: string; source: string; rooms: readonly string[] | null; from?: OwnExtension['from']; isOff?: boolean; pictures?: Shown; posted?: readonly Posted[]}, id: string = crypto.randomUUID(), onto?: OwnExtension, except?: string) => {
    const checks = [sinceNow(id, onto), ...(except === undefined ? [] : [sinceNow(except)])]
    if (!name || !source.trim()) throw new Error('There’s no code here, or it has no name.')
    checkLength(source)
    checkLength([...copy.extensions.map(plain), {id, carried: null, name, from, hash: '0'.repeat(64), at: id, rooms, removed: false, changes: 1, offs: {}}])
    const at = crypto.randomUUID()
    await withCopy(source, async (hash, address) => {
      const yes = await forAll({name, hash, from, at, posted}, id, except)
      if (onto && copy.extensions.find(each => each.id === id)?.changes !== onto.changes) throw new Error(CHANGED)
      checks.forEach(check => check())
      const shown = {[hash]: [], ...shownFor({name, hash, from}, id, pictures)} // or there are none, and that's known: `set` notes where those of all others are
      decide(id, now => ({previous: previousFor(now, {hash, carried: null}), name, from, hash, at, rooms, removed: false, changes: now.changes + 1, stuck: false, stuckIn: now.stuckIn === hash && !isOff ? null : now.stuckIn, unseen: false, ...(isOff ? off(now) : on(now))}), {[hash]: address},
        {keepFirst: true, yes, pictures: shown})
    })
  }
  /** Of the version that they decided about, whatever the room names now. */
  const stateOf = (roomId: string, decision: Kept): StateOfOne => {
    if (!isOn(decision) || !hasAgreedCode(decision)) return {kind: 'off'}
    if (waitsHere(decision)) return {kind: 'waiting'}
    if (decision.stuck) return {kind: 'stuck'}
    if (!copy.code[decision.hash]) return stateWithout(decision.hash)
    if (safe) return {kind: 'safe'}
    const running = runsIn(roomId, decision)
    const state = runner.state(keyOf(running.id))
    return running !== decision && ['on', 'starting'].includes(state.kind) ? {kind: 'own'} : state // or it would be said to be on while neither runs
  }
  const isLookedAt = (extension: Kept) => !waitsHere(extension) && !isUntold(extension)
  /** What they can go back to in one step. */
  const previousOf = (id: string) => {
    const previous = copy.extensions.find(each => each.id === id)?.previous
    return previous && copy.code[previous.hash] ? previous : null
  }

  /** The code of the version before, which they had agreed to. */
  const sourceBefore = async (id: string) => {
    const previous = previousOf(id)
    const source = previous && await codeOf(previous.hash)
    if (!source || await hashOf(source) !== previous.hash) throw new Error('This device doesn’t have the version before any more.')
    return {...previous, source}
  }
  /** Also for one that was never on, so that it isn't asked about again. Without a hash if they never agreed to
   *  this version, or code that they refused could be on by another device's word. */
  const turnOffIn = (roomId: string, extension: Pick<RoomExtension, 'id' | 'eventId'>) => {
    const {id, eventId} = extension
    const isDecided = !!decisionOnVersion(roomId, extension)
    decide(idOf(roomId, extension), now => ({
      carried: {roomId, id, eventId}, rooms: [roomId], stuck: false, unseen: false,
      ...off(now), ...(!isDecided && {from: null, hash: '', at: '', version: undefined, takes: null, changes: now.changes + BY_HAND}),
    }))
  }

  return {
    connect: (connected: Pick<ChatApi, 'ownExtensions' | 'roomSettings' | 'subscribe'> & Asked) => {
      chat = connected
      run() // from the copy, before the account's list is there
      toLookIn.forEach(roomId => void lookIn(roomId))
      toLookIn.clear()
      let seen: string | undefined = ''
      const follow = () => {
        endWhereOpened()
        // Not whenever it's read again, or trying to change it would be a reason to try again.
        const list = JSON.stringify(account())
        if (list === seen) return
        seen = list
        void sync()
      }
      const onOnline = () => {
        waits = 0
        looks.again()
        lookForTaken()
        void sync()
      }
      follow()
      const stop = connected.subscribe(follow)
      addEventListener('online', onOnline)
      return () => {
        stop()
        removeEventListener('online', onOnline)
        clearTimeout(timer)
        chat = null
      }
    },
    list: (): readonly OwnExtension[] => copy.extensions.filter(extension => isOwn(extension) && isThere(extension)),
    /** With those that were removed, and those of rooms. */
    whole: (): readonly OwnExtension[] => copy.extensions,
    state: (id: string): StateOfOne => {
      const extension = copy.extensions.find(each => each.id === id)
      if (!extension || !isOn(extension)) return {kind: extension?.unseen ? 'new' : 'off'}
      if (extension.stuck) return {kind: 'stuck'}
      if (extension.unseen) return {kind: 'new'}
      if (!copy.code[extension.hash]) return stateWithout(extension.hash)
      return safe ? {kind: 'safe'} : runner.state(keyOf(runsFor(extension).id))
    },
    /** By which what it brings is known (`Layers.broughtBy`). */
    keyOf,
    /** For one of the account's list, which may not run here yet. */
    isOn,
    /** The same: whose new versions needn't ask, by their ids. */
    takesFrom: (extension: OwnExtension): readonly string[] | null => (isTaking(extension) ? extension.takes!.people : null),
    /** Whether code of it that doesn't run now has run in this page. */
    hasRunOther: (id: string) => runner.hasRunOther(keyOf(id)),
    code: codeOf,
    pictures: picturesOf,
    keepsPictures,
    hasCode: (hash: string) => hash in copy.code,
    /** The hash of the last code that they know, if it's here, for comparing. */
    agreedHash: (id: string): string | null => {
      const extension = copy.extensions.find(each => each.id === id)
      const hash = extension ? knownHash(extension) : null
      return hash !== null && hash in copy.code ? hash : null
    },
    /** Resolves once this device and the account have told each other what they could. */
    settled: async () => {
      do await Promise.all([going, learning, ...fetching.values(), queue, looks.settled()])
      while (going || fetching.size || queued.size)
    },
    /** Null when there's nothing to agree to. */
    asking,
    /** Whether the account's list was there since achat started, and this device goes by it. */
    isFollowing: () => hasHeard && !asking(),
    /** Whether this device followed a list of the account before. That can get another one, and then it asks again. */
    hasFollowed: () => (copy.follows?.revision ?? 0) > 0,
    isPutOff: () => copy.notNow === account()?.id,
    putOff: ({id}: OwnExtensionList) => set({notNow: id}),
    /** The code of one that's asked about. */
    codeAsked: async (extension: OwnExtension, following?: Fetching) => (extension.carried ? loadCarried(chat!, extension, following) : chat!.ownExtensions.load(extension, following)),
    /** The code of one in the list that isn't on this device. It's kept if there's room. */
    get: async (extension: OwnExtension, following?: Fetching): Promise<string> => {
      const source = await chat!.ownExtensions.load(extension, following)
      await withCopy(source, addCopy).catch(error => console.warn('The code of an extension couldn’t be kept', error))
      return source
    },
    /** `shown` is what the person was shown, and `seen` the ids of those whose code was there. */
    accept: async (shown: OwnExtensionList, seen: ReadonlySet<string>) => {
      const list = account()
      if (!list || JSON.stringify(asking()) !== JSON.stringify(shown)) throw new Error(CHANGED)
      takeIn(list, seen)
      // Only what they were shown, and not what came in between.
      const isShown = ({id, hash}: Kept) => seen.has(id) && list.items.some(each => each.id === id && each.hash === hash)
      if (copy.extensions.some(each => isShown(each) && isUntold(each))) set({extensions: copy.extensions.map(each => (isShown(each) ? {...each, ...toldOf(each, ({hash}) => hash === each.hash)} : each))})
      await sync()
    },
    /** Whether the other devices don't know yet of something that was decided here. */
    isUntold: () => copy.extensions.length > 0 && (asking() !== null || account() === undefined || isAhead(account()!)),
    put,
    mayAdd,
    /** A yes to code that the person was shown, for all places where they have one with its name. It's on and off where it was. `put` says it for one of their own. */
    putInAll: ({name, source, from, pictures, posted}: {name: string; source: string; from: OwnExtension['from']; pictures?: readonly ExtensionPicture[]; posted: readonly Posted[]}): Promise<void> => withCopy(source, async (hash, address) => {
      const checks = named(name).map(({id}) => sinceNow(id))
      const yes = await forAll({name, hash, from, at: crypto.randomUUID(), posted}, null)
      checks.forEach(check => check())
      const hasIt = (each: Kept) => isSameVersion(each.hash, hash) && (isOwn(each) ? isThere(each) : isOn(each))
      if (!inAllPlaces(copy.extensions, yes, null).some(hasIt)) throw new Error('That updated nothing, because you don’t have this any more, or haven’t decided about yours yet. Look at it in “Your extensions”.')
      decideAll(() => copy.extensions, null, {[hash]: address}, {keepFirst: true, yes, pictures: shownFor({name, hash, from}, null, pictures)})
    }),
    /** What `goBack` brings back, if its code is here. */
    previous: (id: string): Pick<Previous, 'hash' | 'from' | 'wasOff'> | null => previousOf(id),
    /** Puts the version before in the place of the one that's there, which is the one before then. It's off if it was. */
    goBack: async (id: string) => {
      const now = copy.extensions.find(each => each.id === id)
      const {source, hash, name, from, wasOff: isOff} = await sourceBefore(id)
      await put({name, source, rooms: now!.rooms, from, isOff, pictures: copy.pictures[hash] ?? []}, id, now)
    },
    /** `offered` is what was on the screen: another device can bring a new version under a finger. `read` is the hash of the code that
     *  the person was shown, for one that's `new` here. */
    turnOn: ({id, hash, rooms}: Pick<OwnExtension, 'id' | 'hash' | 'rooms'>, read?: string): void | Promise<void> => decideForAll(id, now => {
      if (now.hash !== hash || JSON.stringify(now.rooms) !== JSON.stringify(rooms) || (now.unseen && hash !== read)) throw new Error(CHANGED)
      return {stuck: false, stuckIn: now.stuckIn === hash ? null : now.stuckIn, unseen: false, ...on(now)}
    }),
    turnOff: (id: string) => decide(id, off),
    setRooms: (id: string, rooms: readonly string[] | null): void | Promise<void> => {
      const change = ({changes}: Kept) => ({rooms, changes: changes + 1})
      const now = copy.extensions.find(each => each.id === id)
      return now && mayRunHere(now) ? decideForAll(id, change) : decide(id, change)
    },
    /** Only for themselves in one more chat, with the version that this one has (`hash`, as it was on the screen), whose code they've looked at now or before. Each chat
     *  gets one of its own: nothing else may start, one chat can be left without the others, and two devices can add different ones while they're apart. */
    addIn: async (roomId: string, {id, hash}: Pick<OwnExtension, 'id' | 'hash'>, source: string): Promise<void> => {
      const one = copy.extensions.find(each => each.id === id)
      if (one?.hash !== hash) throw new Error(CHANGED)
      const name = nameOf(one)
      const mine = named(name).filter(isOwn)
      const isHere = mine.find(each => mayRunHere(each) && isSameVersion(each.hash, hash) && (each.rooms?.includes(roomId) ?? true))
      if (isHere) return decideForAll(isHere.id, () => ({}))
      /** One that's on here and elsewhere, in another version after two devices decided differently, stays where it is. */
      const wasHere = mine.find(each => isOn(each) && (each.rooms?.includes(roomId) ?? true)) ?? mine.find(each => isOnlyIn(each, roomId))
      await put({name, source, rooms: wasHere && isOn(wasHere) ? wasHere.rooms : [roomId], from: one.from, pictures: copy.pictures[hash] ?? (hasPlace(one) ? {at: one.at, hash} : undefined)}, wasHere?.id ?? justInId(copy.extensions, roomId, name), wasHere)
    },
    /** Takes what they have with this name, only for themselves, out of one chat. One that's on everywhere stays. */
    leave: (roomId: string, name: string) => decideAll(() => copy.extensions.map(each => {
      const {rooms, changes} = each
      if (!isOwn(each) || !rooms?.includes(roomId) || !isSameName(each.name, name)) return each
      return rooms.length > 1 ? {...each, rooms: rooms.filter(other => other !== roomId), changes: changes + 1} : {...each, ...off(each)}
    }), null, {}, {}),
    remove: (id: string) => decide(id, gone),
    /** Their own ones with this name, and it stops for them in the chats that have it. */
    removeAll: (name: string) => {
      const isMeant = (each: Kept) => isSameName(nameOf(each), name) && (isOwn(each) ? isThere(each) : isOn(each))
      waits = 0
      try {
        set(withToTell(withOffsOfChats(copy.extensions.map(each => (!isMeant(each) ? each : isOwn(each) ? {...each, ...gone(each)} : {...each, stuck: false, ...off(each)})), nameOf, false)))
      } finally {
        void sync()
      }
    },
    nameOf,
    isSameVersion,
    /** Everywhere that they have one with this name: their own, and those of chats, as far as those aren't surely gone. What's off is there, too. */
    placesOf: (name: string | null): readonly Place[] => (name === null ? [] : named(name).map(each => ({id: each.id, carried: each.carried, rooms: each.rooms, hash: each.hash, isOn: isOn(each)}))),
    /** One for each version that they have with this name, if they've looked at it. Mostly that's one. With more, `agree` says which. */
    versionsOf: (name: string): readonly OwnExtension[] => named(name).filter(each => (isOwn(each) || isOn(each)) && isLookedAt(each))
      .filter((each, i, all) => all.findIndex(({hash}) => isSameVersion(hash, each.hash)) === i),
    /** The version that this one has is the one for all places. It's on and off where it was. `hash` is what was on the screen. Of their own, those go that have only
     *  places that another one has by then. */
    agree: async (id: string, hash: string) => {
      const now = () => {
        const one = copy.extensions.find(each => each.id === id)
        if (one?.hash !== hash || !isLookedAt(one)) throw new Error(CHANGED)
        return one
      }
      if (!isOwn(now()) && !copy.code[hash]) throw new Error('This device doesn’t have its code yet.')
      await decideForAll(id, () => {
        const one = now()
        return isOwn(one) ? {} : {changes: one.changes + 2 * BY_HAND}
      })
      const isNeedless = (each: Kept) => copy.extensions.some(other => other !== each && isOwn(other) && isThere(other) && isSameVersion(other.hash, each.hash) && isSameName(other.name, each.name)
        && (mayRunHere(other) || (!isOn(other) && !isOn(each))) && (other.rooms === null || !!each.rooms?.every(roomId => other.rooms!.includes(roomId))))
      // The one that they chose goes last, and each one after the other, or two that are alike would both go.
      const {name} = now()
      const mine = copy.extensions.filter(each => isOwn(each) && isThere(each) && isSameName(each.name, name) && !answersIn(each.id).length)
      for (const {id: its} of [...mine.filter(each => each.id !== id), ...mine.filter(each => each.id === id)]) if (isNeedless(copy.extensions.find(each => each.id === its)!)) decide(its, gone)
    },
    /** By the id of the person's own, or `ofRooms.idOf`. */
    answers: {
      /** The name of one that may answer by itself in that room, by its key in the runner. */
      as: (key: string, roomId: string): string | null => {
        const running = copy.extensions.find(({id}) => keyOf(id) === key)
        const allowed = copy.extensions.find(each => (each === running || (!!running && isOwn(each) && isOwn(running) && isSameVersion(each.hash, running.hash))) && answersIn(each.id).includes(roomId))
        return allowed?.answers?.name ?? null
      },
      /** Whether it runs and hears of messages, so that it could answer. */
      isPossible: (id: string) => {
        const extension = copy.extensions.find(each => each.id === id)
        return !!extension && runner.layers.brings(keyOf(runsFor(extension).id), newMessagesFacet)
      },
      rooms: answersIn,
      /** What the person was shown. */
      allow: (id: string, roomId: string, {hash, name, isOpen}: {hash: string; name: string; isOpen: boolean}) => {
        const now = copy.extensions.find(each => each.id === id)
        if (!now || now.hash !== hash || !mayRunHere(now) || (!isOpen && chat?.roomSettings.isOpenToAll(roomId) !== false)) throw new Error(CHANGED)
        if (now.rooms && !now.rooms.includes(roomId)) throw new Error('It doesn’t work in that chat.')
        const others = (those: readonly string[] = []) => those.filter(other => other !== roomId)
        const answers = {hash, name, rooms: [...others(now.answers?.rooms), roomId], open: [...others(now.answers?.open), ...(isOpen ? [roomId] : [])]}
        set({extensions: copy.extensions.map(each => (each === now ? {...now, answers} : each))}, true)
      },
      stop: (id: string, roomId: string) => set({extensions: copy.extensions.map(each => {
        const rooms = each.answers?.rooms.filter(other => other !== roomId) ?? []
        return each.id === id ? {...each, answers: each.answers && rooms.length ? {...each.answers, rooms} : null} : each
      })}),
    },
    /** Those that a room carries, by what the person decided about them. */
    ofRooms: {
      idOf,
      /** Those that are on, in which room, without what a room surely doesn't have any more. */
      on: (): readonly Carried[] => onInRooms().filter(carried => !isGone(carried)),
      /** What the room has in its place by now, if that's known: it can be a newer version. */
      now: (carried: Carried): RoomExtension => {
        const decision = lastDecision(carried.roomId, carried)
        // Where new versions needn't ask, one that wasn't opened yet says nothing: it may come by itself.
        return inOpened(carried) ?? (decision && isTaking(decision) ? undefined : inHeard(carried)) ?? {...carried, addedBy: ''}
      },
      /** The same, but undefined as long as nobody knows. */
      knownNow: (carried: Carried): RoomExtension | undefined => inOpened(carried) ?? inHeard(carried),
      /** Asks what the rooms still have where something is on, and nothing starts for that. With `rooms` only these, and only if nobody knows yet: that's for
       *  what's drawn again and again. */
      look: async (rooms?: readonly string[]): Promise<void> => {
        const wanted = new Set(onInRooms().filter(carried => (rooms === undefined ? isUnknown(carried) || !carriedBy.has(carried.roomId) : rooms.includes(carried.roomId) && isUnknown(carried) && !hasJustFailed(carried))).map(({roomId}) => roomId))
        await Promise.all([...wanted].map(lookIn))
      },
      state: (roomId: string, extension: RoomExtension): ExtensionState => {
        const decision = lastDecision(roomId, extension)
        if (!decision) return {kind: 'new'}
        const theirs = stateOf(roomId, decision)
        if (decision.carried!.eventId === extension.eventId) return theirs
        if (looks.isGoing(decision.id, extension.eventId)) return {kind: 'starting'}
        return {kind: decision.kept === extension.eventId && (mayRunHere(decision) || theirs.kind === 'waiting') ? 'kept' : 'changed', theirs}
      },
      /** The id of what runs for it there: the person's own of the same code, or itself. */
      worksAs: (roomId: string, extension: RoomExtension): string => {
        const decision = lastDecision(roomId, extension)
        return decision ? runsIn(roomId, decision).id : idOf(roomId, extension)
      },
      hasRun: (roomId: string, extension: RoomExtension) => runner.hasRun(keyOf(idOf(roomId, extension))),
      hasRunOther: (roomId: string, extension: RoomExtension) => runner.hasRunOther(keyOf(idOf(roomId, extension))),
      /** Whether the room has it, or is just getting another version. Undefined before the room was opened. */
      has: (roomId: string, {id}: Pick<RoomExtension, 'id'>): boolean | undefined => idsIn(roomId)?.includes(id),
      /** Theirs, where the room is getting another version and nobody knows yet which one that is. */
      betweenVersions: (roomId: string): readonly RoomExtension[] => decidedIn(roomId).flatMap(({carried}) => (inOpened(carried!) ? [] : {id: carried!.id, eventId: carried!.eventId, addedBy: ''})),
      /** What the person has on of each room that they decided anything about, as their account has it, so that all of their devices say the same: whichever version, and the
       *  message that has it. Without what a room surely doesn't have any more. Null where this device waits for their word on one that the others may have on. */
      inUse: (): ReadonlyMap<string, ReadonlyMap<string, string | null> | null> => {
        const byRoom = Map.groupBy(copy.extensions.filter(each => each.carried && !isGone(each.carried) && idsIn(each.carried.roomId)?.includes(each.carried.id) !== false), each => each.carried!.roomId)
        return new Map([...byRoom].map(([roomId, all]) => [roomId, all.some(({unseen}) => unseen) ? null
          : new Map(all.map(each => [each.carried!.id, onThere(each)]))]))
      },
      /** The rooms where they decided that on this device, until `told`. */
      toTell: (): readonly string[] => copy.toTell,
      told: (roomId: string) => set({toTell: copy.toTell.filter(other => other !== roomId)}),
      /** What each room that was opened carries, as far as this knows. */
      opened: (): ReadonlyMap<string, readonly RoomExtension[]> => new Map(carriedBy),
      /** Runs what the room carries and the person agreed to, and nothing else there. */
      run: (roomId: string, carried: readonly RoomExtension[]) => {
        carriedBy.set(roomId, carried)
        looks.again()
        run()
        if (!missingInRooms().length) return
        waits = 0
        void sync()
      },
      /** What they have on while the room has this version, to compare it with: the last code that they know. Null if that was off, or they
       *  never looked at it. `isLast` if that's the code that they have now, and not one from before others came. */
      agreedBefore: async (roomId: string, extension: RoomExtension): Promise<{eventId: string; source: string; hash: string; isLast: boolean} | null> => {
        const decision = lastDecision(roomId, extension)
        if (!decision || decision.carried!.eventId === extension.eventId || !mayRunHere(decision)) return null
        const hash = knownHash(decision)
        const source = hash && await codeOf(hash)
        return source ? {eventId: decision.carried!.eventId, source, hash: hash!, isLast: hash === decision.hash} : null
      },
      /** Whether they said no to it, or had turned it off, in any version. */
      isRefused: (roomId: string, extension: Pick<RoomExtension, 'id'>): boolean => {
        const decision = lastDecision(roomId, extension)
        return !!decision && (!isOn(decision) || !hasAgreedCode(decision))
      },
      /** `source` is what the person was shown, and `from` whose message they took it from. It's a yes for all places where they have one with its name.
       *  `version` is which one it is (`ExtensionCode`), and `isNext` if that surely comes after the one they have. Without either the next
       *  one asks again, and so it does once it was off. One that waits here is on elsewhere, so a yes to it (`isWaitingOne`) takes back no “Keep mine”. */
      turnOn: (roomId: string, {id, eventId}: RoomExtension, source: string, {from = null, version, isNext = false, isWaitingOne = false, pictures}: {from?: OwnExtension['from']; version?: string; isNext?: boolean; isWaitingOne?: boolean; pictures?: readonly ExtensionPicture[]} = {}): Promise<void> => withCopy(source, async (hash, address, checkPress) => {
        const about = {id: idOf(roomId, {id}), carried: {roomId, id, eventId}, hash, rooms: [roomId]}
        const name = readClaims(source).name ?? ''
        const yes = await forAll({name, hash, from, at: crypto.randomUUID()}, about.id)
        checkPress()
        toCopy.add(about.id)
        decide(about.id, now => {
          const isSame = now.hash === hash && now.carried?.eventId === eventId
          if (isWaitingOne && !(isSame && isOn(now))) throw new Error(CHANGED) // they've decided about it on another device meanwhile
          if (isSame && version && now.version && version !== now.version) throw new Error('The server now calls this message a different version than before. So achat can’t tell which one it is.')
          const next = {version: version ?? (isSame ? now.version : undefined), takes: isOn(now) && (isSame || (version && isNext)) ? now.takes ?? null : null}
          const kept = isSame && (isWaitingOne || waitsHere(now)) ? now.kept : undefined
          // More than one “Keep mine” that didn't know of it. But once more to the same, or to what waits here, says little about what they decided elsewhere
          // meanwhile, however often they switch it off and on.
          const weight = isSame && (isWaitingOne || waitsHere(now) || !isUntold(now)) ? 1 : 2 * BY_HAND
          return {...about, kept, at: isSame ? now.at : '', stuck: false, stuckIn: now.stuckIn === hash ? null : now.stuckIn, unseen: false, waits: null, ...on(now), ...toldOf(now, each => each.hash === hash), ...(!isSame && {from}), ...next, name, changes: now.changes + weight}
        }, {[hash]: address}, {keepFirst: true, yes, pictures: shownFor({name, hash, from}, about.id, pictures)})
      }, sinceNow(idOf(roomId, {id}))),
      turnOff: turnOffIn,
      /** No to the version that the room has, which the person was shown, and only to that one. Theirs goes on, and new ones have to ask again: another
       *  could come by itself otherwise, made from this one. It also counts on a device that took this one by itself meanwhile. */
      keep: (roomId: string, extension: RoomExtension) => decide(idOf(roomId, extension), now => {
        if (!mayRunHere(now) || now.carried!.eventId === extension.eventId || !hasVersion(roomId, extension)) throw new Error('This has changed meanwhile. Look at it again.')
        return {...askingAgain(now), kept: extension.eventId, changes: now.changes + BY_HAND}
      }, {}, {keepFirst: true}),
      /** New versions that needn't ask, for one that's on. */
      taking: {
        /** Whose those are, by their ids. Null if they all ask, also while this device asks about another list. */
        people: (roomId: string, extension: Pick<RoomExtension, 'id'>): readonly string[] | null => {
          const decision = lastDecision(roomId, extension)
          return decision && isTaking(decision) && mayRunHere(decision) && !asking() && !isElsewhere(decision, true) ? decision.takes!.people : null
        },
        /** Whether they have it in another place, too, as far as this device knows. Then it always asks. */
        isElsewhere: (roomId: string, extension: Pick<RoomExtension, 'id'>, name: string): boolean => isElsewhere(lastDecision(roomId, extension) ?? {id: idOf(roomId, extension), ...UNKNOWN}, true, name),
        /** Whether new versions needn't have asked until they got it in another place, too. */
        hasEnded: (roomId: string, extension: Pick<RoomExtension, 'id'>): boolean => {
          const decision = lastDecision(roomId, extension)
          return !!decision?.takes && isOn(decision) && !isTaking(decision) && isElsewhere(decision, true)
        },
        /** Which version they turned on. Undefined if achat didn't keep that yet. With code that was used before, the server could say that
         *  it's an older one. */
        version: (roomId: string, extension: RoomExtension): string | undefined => decisionOnVersion(roomId, extension)?.version,
        /** `source`, `version` and `people` are what the person was shown. */
        allow: async (roomId: string, extension: RoomExtension, {source, version, people}: {source: string; version: string; people: readonly string[]}) => {
          const [hash, {name}] = [await hashOf(source), readClaims(source)]
          await lookWhere(({roomId: other, id}) => isSameName(nameOf(lastDecision(other, {id})!), name))
          const now = decisionOnVersion(roomId, extension)
          if (now && isElsewhere(now, true)) throw new Error('You also have this outside this chat. So it asks you before it updates.')
          if (!now || now.hash !== hash || now.version !== version || !mayRunHere(now) || !people.length || !hasVersion(roomId, extension)) throw new Error(CHANGED)
          const takes = {people: [...people].sort(), offs: timesOf(now.offs), asks: now.asks ?? {}}
          decide(now.id, () => ({takes, changes: now.changes + 1}), {}, {keepFirst: true})
        },
        stop: (roomId: string, extension: Pick<RoomExtension, 'id'>) => { if (lastDecision(roomId, extension)) decide(idOf(roomId, extension), askingAgain) },
        /** What came like that and nobody has been told yet, also if the room has none any more. `known` is the hash of the last code that
         *  they know, and `wasOff` if that was off or stuck here, and `isWaiting` if it doesn't run here because they had said on another device that it has to ask. */
        news: (): readonly {roomId: string; id: string; eventId: string; came: readonly CameVersion[]; known: string | null; wasOff: boolean; hash: string; isUntold: boolean; isOn: boolean; isWaiting: boolean; isOwn: boolean}[] =>
          copy.extensions.filter(each => each.carried && hasNews(each)).map(each => {
            const previous = previousOf(each.id)
            const known = previous?.hash ?? null
            return {
              ...each.carried!, came: untold(each), known, wasOff: !!previous?.wasOff, hash: each.hash, isUntold: isUntold(each), isOn: isOn(each) && hasAgreedCode(each),
              isWaiting: isOn(each) && isWaiting(each), isOwn: known !== null && ownThere(each.carried!.roomId, {hash: known}) !== undefined,
            }
          }),
        /** `shown` is what they were told. */
        told: (roomId: string, extension: Pick<RoomExtension, 'id'>, shown: readonly CameVersion[]) => {
          if (lastDecision(roomId, extension)) decide(idOf(roomId, extension), now => toldOf(now, isAmong(shown)))
        },
        /** The code of one that came, if the room still has it. */
        codeOf: (roomId: string, {id}: Pick<RoomExtension, 'id'>, {eventId, hash}: CameVersion) => loadCarried(chat!, {carried: {roomId, id, eventId}, hash, at: ''}),
        /** To the last version that they know. The room has another one, so theirs becomes one of their own, only for there, and the room's
         *  one is off for them. */
        goBack: async (roomId: string, extension: Pick<RoomExtension, 'id'>, shown: readonly CameVersion[]): Promise<void> => {
          const now = lastDecision(roomId, extension)
          const {source, hash, from, wasOff: isOff} = await sourceBefore(now?.id ?? '')
          const name = readClaims(source).name ?? ''
          if (!ownThere(roomId, {hash})) await put({name, source, rooms: [roomId], from, isOff}, freeInsteadId(copy.extensions, {roomId, id: extension.id}, each => isSameName(each.name, name)), undefined, now!.id)
          turnOffIn(roomId, {id: extension.id, eventId: now!.carried!.eventId})
          decide(now!.id, each => toldOf(each, isAmong(shown)))
        },
      },
      /** The code that they agreed to, for as long as it's on. */
      approved: async (roomId: string, extension: RoomExtension): Promise<string | null> => {
        const decision = decisionOnVersion(roomId, extension)
        return decision && mayRunHere(decision) ? codeOf(decision.hash) : null
      },
      /** What it is, with all of its code. If the server doesn't give that, what they have on stands for it, but only if the message names exactly that.
       *  `isLost` if the server doesn't have the file any more. */
      load: async ({roomExtensions}: Pick<ChatApi, 'roomExtensions'>, roomId: string, extension: RoomExtension, following?: Fetching): Promise<{code: ExtensionCode; isLost: boolean}> => {
        try {
          const code = await roomExtensions.load(roomId, extension, following)
          const decision = decisionOnVersion(roomId, extension)
          // It's on, and was only waiting for this.
          if (decision && mayRunHere(decision) && decision.hash === code.hash && !copy.code[code.hash]) await withCopy(code.source, addCopy).catch(error => console.warn('The code of an extension couldn’t be kept', error))
          return {code, isLost: false}
        } catch (failure) {
          const isLost = failure instanceof Gone
          const decision = decisionOnVersion(roomId, extension)
          const source = decision && mayRunHere(decision) ? await codeOf(decision.hash) : null
          const about = source === null ? null : await roomExtensions.look(roomId, extension)
          if (about?.hash === decision?.hash && source !== null) return {code: {...about!, source, isAsWritten: false}, isLost}
          throw isLost ? new Error(LOST) : failure
        }
      },
      /** Whether this isn't the code, or not the version, that they turned on last for the same message. Only a server that swaps it does that. */
      isSwapped: async (roomId: string, extension: RoomExtension, source: string, version?: string): Promise<boolean> => {
        const decision = decisionOnVersion(roomId, extension)
        return !!decision?.hash && (decision.hash !== await hashOf(source) || !!(version && decision.version && version !== decision.version))
      },
    },
    /** Takes those that achat got stuck with out of use, on this device. */
    stop: (keys: readonly string[]) => {
      const isStuck = ({id}: Kept) => keys.includes(keyOf(id)) || keys.includes(oldKeyOf(userId, id))
      if (copy.extensions.some(isStuck)) set({extensions: copy.extensions.map(each => (isStuck(each) ? {...each, stuck: true, stuckIn: each.hash} : each))})
    },
  }
}
