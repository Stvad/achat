import type {ChatApi, OwnExtension, OwnExtensionList, RoomExtension} from '@/chat/api'
import {hashOf} from '@/chat/hash'
import {beginningOf} from '../../../shared/extension'
import {checkLength} from '@/chat/ownExtensions'
import {within} from '@/chat/until'
import {dropCode, keepCode, PREFIX, readCode} from './code'
import {newMessagesFacet} from '../extensionPoints'
import {isOn, isSame, isTaking, merge, switchedOff, switchedOn, wasSwitchedOffSince} from './merge'
import {forgetOldDecisions, oldDecisions, oldKeyOf} from './oldDecisions'
import type {Runner, Wanted} from './runner'
import type {ExtensionState} from './running'
import {readTaken, type Asked, type Takes} from './taking'

/** How long until a device tries again to get or tell something. Twice as long each time. */
const TRY_AGAIN_MS = 5000
const LONGEST_WAIT_MS = 10 * 60_000
/** For finding out about a new version. After that it asks. */
const READ_MS = 30_000
const MOST_OF_NAME = 60

interface Kept extends OwnExtension {
  /** achat got stuck while it ran, on this device. */
  stuck: boolean
  /** Its code wasn't there to look at when the person agreed to the others. */
  unseen: boolean
  /** Where it may answer by itself, on this device only: with several, each would answer. Null once it's off or its code
   *  is another. `name` is what the person was asked about. For `open`, they were told that anyone may come in. */
  answers: {hash: string; name: string; rooms: readonly string[]; open: readonly string[]} | null
  /** The version before, which they had agreed to as well, as long as this device has its code. For one of a room only once a version
   *  came without asking. Then it's the last one that they were told about. */
  previous: Pick<OwnExtension, 'hash' | 'name' | 'from'> | null
  /** The hash of code that came without asking, once the person has been told on this device. */
  told: string | null
}
interface Copy {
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
  /** Where there's code in the account that the list named no more. It goes at the next start, unless it's used again by
   *  then: at once, it could be what another device is just starting to use. */
  leftOver: readonly string[]
}
const NOWHERE: readonly string[] = []
const NOTHING: Omit<Copy, 'device'> = {follows: null, notNow: null, extensions: [], code: {}, leftOver: []}

const read = (key: string): Copy => {
  const none = {...NOTHING, device: crypto.randomUUID().slice(0, 8)}
  try {
    const copy = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<Copy> | null // only achat writes there
    // Older ones don't say whose an extension was, and can have half of a character in a name. The engine saves no list with that.
    return copy && Array.isArray(copy.extensions) && copy.code ? {...none, ...copy, extensions: copy.extensions.map(each => ({...each, name: (each.name ?? '').toWellFormed(), from: each.from ?? null, previous: each.previous ?? null, told: each.told ?? null}))} : none
  } catch {
    return none
  }
}
const plain = ({id, carried, name, from, hash, at, rooms, removed, changes, offs, takes, asks}: OwnExtension): OwnExtension =>
  ({id, carried, name, from, hash, at, rooms, removed, changes, offs, ...(takes && {takes}), ...(asks && {asks})})
const isThere = ({removed}: OwnExtension) => !removed
const isOwn = ({carried}: OwnExtension) => carried === null
/** Whether they agreed to any code of it, though it may be off now. */
const hasAgreedCode = ({removed, hash}: OwnExtension) => !removed && hash !== ''
const mayRunHere = (extension: Kept) => hasAgreedCode(extension) && isOn(extension) && !extension.stuck && !extension.unseen
/** One of a room that's off leaves no copy here. The room has the code. */
const keepsCopy = (extension: Kept) => (isOwn(extension) ? isThere(extension) : mayRunHere(extension))
/** Where it may still answer by itself, after something was decided. */
const stillAnswering = (extension: Kept): Kept['answers'] => {
  const {answers, hash, rooms} = extension
  if (!answers || !mayRunHere(extension) || answers.hash !== hash) return null
  const left = answers.rooms.filter(roomId => rooms === null || rooms.includes(roomId))
  return left.length === answers.rooms.length ? answers : left.length ? {...answers, rooms: left} : null
}
/** One that goes because another takes its place, and the hash of its code as the person saw it. */
export type InsteadOf = Pick<OwnExtension, 'id' | 'hash'>
const UNKNOWN: Omit<Kept, 'id'> = {carried: null, name: '', from: null, hash: '', at: '', rooms: null, removed: false, changes: 0, offs: {}, stuck: false, unseen: false, answers: null, previous: null, told: null}
/** Whether its code came without asking, because the person chose that. */
const hasCome = ({takes, hash}: OwnExtension) => !!takes && takes.came === hash
/** And they haven't been told here yet. */
const isNews = (extension: Kept) => hasCome(extension) && mayRunHere(extension) && extension.told !== extension.hash
/** What becomes the version before once there's other code. Never code that they hadn't agreed to. */
const previousFor = (now: Kept, next: Pick<OwnExtension, 'hash' | 'takes' | 'carried'>): Kept['previous'] => {
  if (next.carried && !(next.takes && next.takes.came === next.hash)) return null
  return now.hash === next.hash || !hasAgreedCode(now) || now.unseen || isNews(now) ? now.previous : {hash: now.hash, name: now.name, from: now.from}
}
/** The id of what the person decided about a room's extension. Their own have a random one without a space. */
const idOf = (roomId: string, {id}: Pick<RoomExtension, 'id'>) => `${roomId} ${id}`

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
  let chat: (Pick<ChatApi, 'ownExtensions' | 'roomSettings'> & Asked) | null = null

  const keyOf = (id: string) => `own ${id}`
  const wanted = (extensions: readonly Kept[], kind: Wanted['reach']['kind']) => new Map<string, Wanted>(safe ? [] : extensions
    .filter(extension => mayRunHere(extension) && copy.code[extension.hash]).map(({id, hash, rooms}) => [keyOf(id), {address: copy.code[hash], reach: {kind, rooms}}]))
  const lastDecision = (roomId: string, extension: Pick<RoomExtension, 'id'>) => copy.extensions.find(({id}) => id === idOf(roomId, extension))
  /** What they decided about exactly this version. */
  const decisionOnVersion = (roomId: string, extension: RoomExtension) => {
    const decision = lastDecision(roomId, extension)
    return decision?.carried!.eventId === extension.eventId ? decision : undefined
  }
  /** What the rooms that were opened carry. */
  const carriedBy = new Map<string, readonly RoomExtension[]>()
  const decidedIn = (roomId: string) => carriedBy.get(roomId)?.flatMap(extension => decisionOnVersion(roomId, extension) ?? []) ?? []
  /** Whether the person's own of exactly this code works there. Then the room's one waits, or they'd have everything twice. */
  const isOwnThere = (roomId: string, {hash}: OwnExtension) =>
    copy.extensions.some(each => isOwn(each) && each.hash === hash && mayRunHere(each) && (each.rooms?.includes(roomId) ?? true))
  /** Those of rooms that are on and have the same code there as one of the person's own, which is then for `rooms`. */
  const waitingFor = (own: OwnExtension | undefined, rooms: readonly string[] | null) => copy.extensions.filter(({carried, hash, offs}) =>
    own && carried && isOn({offs}) && hash === own.hash && [own.rooms, rooms].every(those => those?.includes(carried.roomId) ?? true))
  const run = () => {
    runner.run('own', wanted(copy.extensions.filter(isOwn), 'person'))
    for (const roomId of carriedBy.keys()) runner.run(roomId, wanted(decidedIn(roomId).filter(decision => !isOwnThere(roomId, decision)), 'room'))
    lookForTaken()
  }
  const codeOf = async (hash: string): Promise<string | null> => (copy.code[hash] ? readCode(copy.code[hash]) : null)
  /** Counts at once. Throws if it couldn't be kept for the next start, and then `keepFirst` changes nothing. */
  const set = (change: Partial<Copy>, keepFirst = false) => {
    if (isOver()) throw new Error('achat was closed meanwhile.') // and someone may have signed out
    const merged = {...copy, ...change}
    const next = {...merged, extensions: merged.extensions.map(each => ({...each, answers: stillAnswering(each)}))}
    const used = new Set(next.extensions.flatMap(each => [...(keepsCopy(each) ? [each.hash] : []), ...(each.previous ? [each.previous.hash] : [])]))
    const after: Copy = {...next, code: Object.fromEntries(Object.entries(next.code).filter(([hash]) => used.has(hash)))}
    let failed: {why: unknown} | null = null
    try {
      localStorage.setItem(place, JSON.stringify(after))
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
  /** What the person hasn't decided about here isn't told as if they had. */
  const isAhead = (list: OwnExtensionList | null) => copy.extensions.some(extension => !isSame(extension, inList(list, extension)) && !(extension.unseen && !inList(list, extension)))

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
      // It came to another device while the person said on one that new versions have to ask.
      const isTooLate = isNew && hasCome(both) && !isTaking(both)
      return {...both, stuck: mine.stuck && !isNew, unseen: !wasShown && hasAgreedCode(both) && (mine.unseen || isTooLate || (isNew && (isOld || isUnseen(both)))), answers: wasSwitchedOffSince(mine, both) ? null : mine.answers, previous: both.removed ? null : previousFor(mine, both), told: mine.told}
    })
    // One in an older list that this device doesn't know is from another device that hadn't heard of the newer one, unless
    // the server made that list up from old ones. So it's kept, but the person decides.
    const more = list.items.filter(({id}) => !copy.extensions.some(mine => mine.id === id)).map((theirs): Kept => ({...theirs, stuck: false, unseen: isUnseen(theirs) || (isOld && isThere(theirs)), answers: null, previous: null, told: null}))
    const next = {follows: isOld || (seen === null && !isFollowed) ? follows : {id: list.id, revision: list.revision}, extensions: [...known, ...more]}
    if (JSON.stringify(next) !== JSON.stringify({follows, extensions: copy.extensions})) set(next)
  }

  const addCopy = (hash: string, address: string) => { if (!isOver() && !copy.code[hash]) set({code: {...copy.code, [hash]: address}}) }
  /** Keeps a copy of the code only if `take` takes it over. */
  const withCopy = async (source: string, take: (hash: string, address: string) => void) => {
    const {hash, address} = await keepCode(source)
    try {
      take(hash, address)
    } finally {
      if (copy.code[hash] !== address) dropCode(address)
    }
  }

  let looked = false
  /** The browser can lose one part of its storage and keep another. */
  const dropLost = async () => {
    const kept = await Promise.all(Object.entries(copy.code).map(async ([hash, address]) => [hash, address, await readCode(address)] as const))
    const lost = kept.filter(([hash, address, source]) => source === null && copy.code[hash] === address).map(([hash]) => hash)
    if (lost.length) set({code: Object.fromEntries(Object.entries(copy.code).filter(([hash]) => !lost.includes(hash)))})
  }
  const missing = () => copy.extensions.filter(extension => isOwn(extension) && isThere(extension) && !copy.code[extension.hash])
  const fetchCode = async ({load}: ChatApi['ownExtensions']) => {
    for (const extension of missing()) {
      const source = await load(extension).catch(() => null)
      if (source !== null) await withCopy(source, addCopy)
    }
  }
  /** Where this device saved code since achat started. The account can take a moment to have it. */
  const saved = new Set<string>()
  /** Puts code into the account that isn't there, though this device has it. Another device may have taken it away
   *  without knowing that it's needed again. */
  const saveCode = async ({load, save}: ChatApi['ownExtensions']) => {
    const next = () => copy.extensions.find(extension => isOwn(extension) && isThere(extension) && copy.code[extension.hash] && !saved.has(extension.at))
    for (let extension = next(); extension; extension = next()) {
      const {hash, at} = extension
      const isInAccount = await load(extension).then(() => true, () => false)
      if (!copy.code[hash]) continue // not needed any more, for now
      const source = isInAccount ? null : await readCode(copy.code[hash])
      if (source !== null) await save(at, source)
      saved.add(at)
    }
    return next
  }
  const tell = async (own: ChatApi['ownExtensions'], list: OwnExtensionList | null) => {
    let told: OwnExtensionList | null = null
    const unsaved = await saveCode(own)
    await own.update(now => {
      told = null
      const isOurs = now?.id === copy.follows?.id
      if (isOver() || (now && !isOurs && now.items.some(hasAgreedCode))) return null // to be asked about first
      const isNewest = isOurs && now !== null && now.revision >= copy.follows!.revision
      if (now) takeIn(now)
      if (!isAhead(now)) return null
      if (unsaved() !== undefined) { // decided while this waited
        again = true
        return null
      }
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
      return told = {id, revision: Math.max(isOurs && now ? now.revision : 0, revision) + 1, items: copy.extensions.filter(extension => !extension.unseen || (isNewest && inList(now, extension))).map(plain)}
    })
    const now = told as OwnExtensionList | null
    if (!now) return
    set({follows: {id: now.id, revision: now.revision}, leftOver: [...new Set([...copy.leftOver, ...list?.items.filter(one => isOwn(one) && isThere(one)).map(({at}) => at) ?? []])]})
  }
  const clearUp = async (own: ChatApi['ownExtensions'], list: OwnExtensionList | null) => {
    if (!copy.leftOver.length) return
    const used = new Set([...copy.extensions, ...list?.items ?? []].filter(isThere).map(({at}) => at))
    for (const at of copy.leftOver) if (!used.has(at)) await own.forget(at)
    set({leftOver: []})
  }

  /** From the room, if it's still what the person agreed to. */
  const loadCarried = async ({roomExtensions}: Pick<ChatApi, 'roomExtensions'>, {carried, hash}: OwnExtension) => {
    const {source} = await roomExtensions.load(carried!.roomId, {...carried!, addedBy: ''})
    if (await hashOf(source) !== hash) throw new Error('The server has other code than what was turned on.')
    return source
  }
  /** What was turned on elsewhere, or lost here, in the rooms that were opened. */
  const missingInRooms = () => [...carriedBy.keys()].flatMap(decidedIn).filter(decision => mayRunHere(decision) && !copy.code[decision.hash])
  /** By decision. */
  const fetching = new Map<string, Promise<void>>()
  /** Nothing waits for it, because a room's server can take its time, and an off has to get to the other devices. */
  const fetchInRooms = (from: Pick<ChatApi, 'roomExtensions'>) => missingInRooms().filter(({id}) => !fetching.has(id)).forEach(decision => {
    fetching.set(decision.id, loadCarried(from, decision).then(source => withCopy(source, addCopy))
      .catch(error => console.warn('The code of a conversation’s extension couldn’t be fetched', error)).finally(() => fetching.delete(decision.id)))
  })

  let waits = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let going: Promise<void> | null = null
  let again = false
  const once = async () => {
    const own = chat?.ownExtensions
    const list = account()
    if (!own || list === undefined || asking() || isOver()) return
    if (list) takeIn(list)
    if (!looked) {
      looked = true
      await dropLost()
      await clearUp(own, list)
    }
    await fetchCode(own)
    if (isAhead(list)) await tell(own, list)
    else await saveCode(own)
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
      fetchInRooms(chat)
      const isTold = account() === undefined || asking() || (!missing().length && !isAhead(account()!))
      if (isTold && !missingInRooms().length) waits = 0
      else timer = setTimeout(() => void sync(), Math.min(TRY_AGAIN_MS * 2 ** waits++, LONGEST_WAIT_MS))
    })
    return going
  }

  /** What the person decides counts here at once. The other devices hear of it when they can. What it's `insteadOf` goes in the same
   *  step, unless it has other code by now than what the person saw, and those that are `offToo` are turned off. */
  const decide = (id: string, change: (now: Kept) => Partial<Kept>, code: Record<string, string> = {}, {keepFirst = false, insteadOf, offToo = []}: {keepFirst?: boolean; insteadOf?: InsteadOf; offToo?: readonly Kept[]} = {}) => {
    const known = copy.extensions.find(each => each.id === id)
    const now = known ?? {id, ...UNKNOWN}
    waits = 0
    try {
      const after = {...now, ...change(now)}
      // In its place, because the page shows them in this order, and another would come under the finger.
      const rest = copy.extensions.map(each => (each.id === insteadOf?.id && each.hash === insteadOf.hash ? {...each, ...gone(each)} : offToo.includes(each) ? {...each, ...off(each)} : each))
      set({code: {...copy.code, ...code}, extensions: known ? rest.map(each => (each.id === id ? after : each)) : [...rest, after]}, keepFirst)
    } finally {
      void sync()
    }
  }
  const on = (now: Kept) => ({offs: switchedOn(now)})
  /** Also if it's off already: someone may have turned it on elsewhere, and that can come later. */
  const off = (now: Kept) => ({offs: switchedOff(now, copy.device)})
  const gone = (now: Kept) => ({name: '', from: null, hash: '', at: '', rooms: null, removed: true, previous: null, takes: null, changes: now.changes + 1, ...off(now)})

  /** Counted like an off, so that nothing older brings it back. Also if this device doesn't know that they needn't ask: another one
   *  can have been told so, and that can come later. */
  const askingAgain = (now: Kept): Partial<Kept> => ({asks: switchedOff({offs: now.asks ?? {}}, copy.device), ...(now.takes && {takes: null, changes: now.changes + 1})})

  /** By decision: the version that may come without asking, and whether that's still being found out. */
  const looking = new Map<string, {eventId: string; isOver: boolean; failed: boolean; done: Promise<void>}>()
  const hasVersion = (roomId: string, {id, eventId}: RoomExtension) => !!carriedBy.get(roomId)?.some(each => each.id === id && each.eventId === eventId)
  const take = async (roomId: string, extension: RoomExtension, before: Kept) => {
    const code = await within(READ_MS, readTaken(chat!, roomId, extension, before.takes!), 'The new version couldn’t be read in time.')
    if (!code) return
    const {source, version, writer, writtenBy} = code
    await withCopy(source, (hash, address) => {
      const now = lastDecision(roomId, extension)
      const isSo = now?.hash === before.hash && isTaking(now) && mayRunHere(now) && JSON.stringify(now.takes) === JSON.stringify(before.takes) && hasVersion(roomId, extension)
      if (!isSo) return // decided meanwhile, or there's another one by now
      const next = {
        carried: {roomId, id: extension.id, eventId: extension.eventId}, hash, takes: {people: now.takes!.people, version, came: hash},
        from: {id: writer.id, name: beginningOf(writtenBy, MOST_OF_NAME), isChanged: false, isSure: true}, changes: now.changes + 1,
      }
      checkLength(copy.extensions.map(each => plain(each === now ? {...each, ...next} : each)))
      decide(now.id, () => ({...next, previous: previousFor(now, next)}), {[hash]: address}, {keepFirst: true})
    })
  }
  /** Looks once at each new version that needn't ask, in the rooms that were opened. If it isn't certain, it asks. */
  const lookForTaken = () => {
    if (safe || !chat || isOver()) return
    for (const [roomId, carried] of carriedBy) for (const extension of carried) {
      const decision = lastDecision(roomId, extension)
      const {eventId} = extension
      if (!decision || decision.carried!.eventId === eventId || !isTaking(decision) || !mayRunHere(decision) || looking.get(decision.id)?.eventId === eventId) continue
      const look = {eventId, isOver: false, failed: false, done: Promise.resolve()}
      looking.set(decision.id, look)
      look.done = take(roomId, extension, decision).catch(error => {
        look.failed = true
        console.warn('A new version of an extension couldn’t be looked at, so it asks', error)
      }).finally(() => {
        look.isOver = true
        if (!isOver()) run()
      })
    }
  }
  /** After what may have been only the connection. */
  const lookAgain = () => looking.forEach(({failed}, id) => { if (failed) looking.delete(id) })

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

  /** `source` is what the person was shown, now or when they agreed to it before. With `id`, it's a new version of that one,
   *  as it was on the screen (`onto`): another device can have removed it or changed where it counts. */
  const put = async ({name, source, rooms, from = null}: {name: string; source: string; rooms: readonly string[] | null; from?: OwnExtension['from']}, id: string = crypto.randomUUID(), onto?: Pick<OwnExtension, 'changes'>) => {
    if (!name || !source.trim()) throw new Error('There’s no code, or it has no name.')
    checkLength(source)
    checkLength([...copy.extensions.map(plain), {id, carried: null, name, from, hash: '0'.repeat(64), at: id, rooms, removed: false, changes: 1, offs: {}}])
    const at = crypto.randomUUID()
    await withCopy(source, (hash, address) => {
      const before = copy.extensions.find(each => each.id === id)
      if (onto && before?.changes !== onto.changes) throw new Error('This has changed meanwhile. Look at it again.')
      decide(id, now => ({previous: previousFor(now, {hash, carried: null}), name, from, hash, at, rooms, removed: false, changes: now.changes + 1, stuck: false, unseen: false, ...on(now)}), {[hash]: address},
        {offToo: before?.hash === hash ? [] : waitingFor(before, rooms)}) // or they'd work there beside the new version
    })
  }
  /** What they can go back to in one step. */
  const previousOf = (id: string) => {
    const previous = copy.extensions.find(each => each.id === id)?.previous
    return previous && copy.code[previous.hash] ? previous : null
  }

  const own = {
    connect: (connected: Pick<ChatApi, 'ownExtensions' | 'roomSettings' | 'subscribe'> & Asked) => {
      chat = connected
      run() // from the copy, before the account's list is there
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
        lookAgain()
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
    state: (id: string): ExtensionState => {
      const extension = copy.extensions.find(each => each.id === id)
      if (!extension || !isOn(extension)) return {kind: extension?.unseen ? 'new' : 'off'}
      if (extension.stuck) return {kind: 'stuck'}
      if (!copy.code[extension.hash]) return {kind: 'missing'}
      if (extension.unseen) return {kind: 'new'}
      return safe ? {kind: 'safe'} : runner.state(keyOf(id))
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
    hasCode: (hash: string) => hash in copy.code,
    /** The hash of the code that they agreed to, if it's here, for comparing. Null also for what's here but waits for them to look
     *  at it: what stays the same in the next version is something that they never saw, then. */
    agreedHash: (id: string): string | null => {
      const extension = copy.extensions.find(each => each.id === id)
      return extension && hasAgreedCode(extension) && !extension.unseen && extension.hash in copy.code ? extension.hash : null
    },
    /** Resolves once this device and the account have told each other what they could. */
    settled: async () => {
      const isLooking = () => [...looking.values()].some(({isOver: isDone}) => !isDone)
      while (going || fetching.size || isLooking()) await Promise.all([going, ...fetching.values(), ...[...looking.values()].map(({done}) => done)])
    },
    /** Null when there's nothing to agree to. */
    asking,
    isPutOff: () => copy.notNow === account()?.id,
    putOff: ({id}: OwnExtensionList) => set({notNow: id}),
    /** The code of one that's asked about. */
    codeAsked: async (extension: OwnExtension) => (extension.carried ? loadCarried(chat!, extension) : chat!.ownExtensions.load(extension)),
    /** `shown` is what the person was shown, and `seen` the ids of those whose code was there. */
    accept: async (shown: OwnExtensionList, seen: ReadonlySet<string>) => {
      const list = account()
      if (!list || JSON.stringify(asking()) !== JSON.stringify(shown)) throw new Error('This has changed meanwhile. Look at it again.')
      takeIn(list, seen)
      await sync()
    },
    /** Whether the other devices don't know yet of something that was decided here. */
    isUntold: () => copy.extensions.length > 0 && (asking() !== null || account() === undefined || isAhead(account()!)),
    put,
    /** The hash of the code that `goBack` brings back, if it's here. */
    previousHash: (id: string): string | null => previousOf(id)?.hash ?? null,
    /** Puts the version before in the place of the one that's there, which is the one before then. */
    goBack: async (id: string) => {
      const [previous, now] = [previousOf(id), copy.extensions.find(each => each.id === id)]
      const source = previous && await readCode(copy.code[previous.hash])
      if (!now || !source || await hashOf(source) !== previous.hash) throw new Error('The version before isn’t on this device any more.')
      await put({name: previous.name, source, rooms: now.rooms, from: previous.from}, id, now)
    },
    /** The rooms where one of the room's goes off with the next version of this, if that's for `rooms`. */
    waitingIn: (id: string, rooms: readonly string[] | null = null): readonly string[] => waitingFor(copy.extensions.find(each => each.id === id), rooms).map(({carried}) => carried!.roomId),
    /** `offered` is what was on the screen: another device can bring a new version under a finger. `read` is the hash of the code that
     *  the person was shown, for one that's `new` here. */
    turnOn: ({id, hash, rooms}: Pick<OwnExtension, 'id' | 'hash' | 'rooms'>, read?: string) => decide(id, now => {
      if (now.hash !== hash || JSON.stringify(now.rooms) !== JSON.stringify(rooms) || (now.unseen && hash !== read)) throw new Error('This has changed meanwhile. Look at it again.')
      return {stuck: false, unseen: false, ...on(now)}
    }),
    turnOff: (id: string) => decide(id, off),
    setRooms: (id: string, rooms: readonly string[] | null) => decide(id, ({changes}) => ({rooms, changes: changes + 1})),
    remove: (id: string) => decide(id, gone),
    /** By the id of the person's own, or `ofRooms.idOf`. */
    answers: {
      /** The name of one that may answer by itself in that room, by its key in the runner. */
      as: (key: string, roomId: string): string | null => {
        const extension = copy.extensions.find(({id}) => keyOf(id) === key)
        return extension?.answers && answersIn(extension.id).includes(roomId) ? extension.answers.name : null
      },
      /** Whether it runs and hears of messages, so that it could answer. */
      isPossible: (id: string) => runner.layers.brings(keyOf(id), newMessagesFacet),
      rooms: answersIn,
      /** What the person was shown. */
      allow: (id: string, roomId: string, {hash, name, isOpen}: {hash: string; name: string; isOpen: boolean}) => {
        const now = copy.extensions.find(each => each.id === id)
        if (!now || now.hash !== hash || !mayRunHere(now) || (!isOpen && chat?.roomSettings.isOpenToAll(roomId) !== false)) throw new Error('This has changed meanwhile. Look at it again.')
        if (now.rooms && !now.rooms.includes(roomId)) throw new Error('It doesn’t work in that conversation.')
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
      /** Those that are on, in which room. */
      on: (): readonly NonNullable<OwnExtension['carried']>[] => copy.extensions.flatMap(extension => (extension.carried && isOn(extension) && hasAgreedCode(extension) ? [extension.carried] : [])),
      state: (roomId: string, extension: RoomExtension): ExtensionState => {
        const decision = lastDecision(roomId, extension)
        if (!decision) return {kind: 'new'}
        if (decision.carried!.eventId !== extension.eventId) {
          const look = looking.get(decision.id)
          return {kind: look?.eventId === extension.eventId && !look.isOver ? 'starting' : 'changed'}
        }
        if (!isOn(decision) || !hasAgreedCode(decision)) return {kind: 'off'}
        if (decision.unseen) return {kind: 'new'}
        if (decision.stuck) return {kind: 'stuck'}
        if (!copy.code[decision.hash]) return {kind: 'missing'}
        if (safe) return {kind: 'safe'}
        return isOwnThere(roomId, decision) ? {kind: 'own'} : runner.state(keyOf(decision.id))
      },
      hasRun: (roomId: string, extension: RoomExtension) => runner.hasRun(keyOf(idOf(roomId, extension))),
      /** What each room that was opened carries, as far as this knows. */
      opened: (): ReadonlyMap<string, readonly RoomExtension[]> => new Map(carriedBy),
      /** Runs what the room carries and the person agreed to, and nothing else there. */
      run: (roomId: string, carried: readonly RoomExtension[]) => {
        carriedBy.set(roomId, carried)
        lookAgain()
        run()
        if (!missingInRooms().length) return
        waits = 0
        void sync()
      },
      /** What they had on until the room got this version, to compare it with. Null if that was off, or they never looked at it.
       *  `isOwn` if their own of that code works there, and goes on. */
      agreedBefore: async (roomId: string, extension: RoomExtension): Promise<{eventId: string; source: string; isOwn: boolean} | null> => {
        const decision = lastDecision(roomId, extension)
        if (!decision || decision.carried!.eventId === extension.eventId || !mayRunHere(decision)) return null
        const source = await codeOf(decision.hash)
        return source === null ? null : {eventId: decision.carried!.eventId, source, isOwn: isOwnThere(roomId, decision)}
      },
      /** Whether they said no to it, or had turned it off, in any version. */
      isRefused: (roomId: string, extension: Pick<RoomExtension, 'id'>): boolean => {
        const decision = lastDecision(roomId, extension)
        return !!decision && (!isOn(decision) || !hasAgreedCode(decision))
      },
      /** `source` is what the person was shown. `insteadOf` is one of their own that moves there, and `from` whose message they took it from.
       *  Without its `version` (`ExtensionCode`), the next one asks again. */
      turnOn: (roomId: string, {id, eventId}: RoomExtension, source: string, {insteadOf, from = null, version}: {insteadOf?: InsteadOf; from?: OwnExtension['from']; version?: string} = {}): Promise<void> => withCopy(source, (hash, address) => {
        const about = {id: idOf(roomId, {id}), carried: {roomId, id, eventId}, hash, rooms: [roomId]}
        checkLength([...copy.extensions.map(plain), {...UNKNOWN, ...about, from}])
        decide(about.id, now => ({
          ...about, stuck: false, unseen: false, ...on(now),
          ...(now.hash !== hash || now.carried?.eventId !== eventId) && {from, takes: now.takes && version ? {people: now.takes.people, version} : null, previous: null, changes: now.changes + 1},
        }), {[hash]: address}, {keepFirst: true, insteadOf})
      }),
      /** Also for one that was never on, so that it isn't asked about again. Without a hash if they never agreed to
       *  this version, or code that they refused could be on by another device's word. */
      turnOff: (roomId: string, extension: RoomExtension) => {
        const {id, eventId} = extension
        const isDecided = !!decisionOnVersion(roomId, extension)
        decide(idOf(roomId, extension), now => ({
          carried: {roomId, id, eventId}, rooms: [roomId], stuck: false, unseen: false,
          ...off(now), ...askingAgain(now), previous: null, ...(!isDecided && {from: null, hash: '', changes: now.changes + 1}),
        }))
      },
      /** New versions that needn't ask, for one that's on. */
      taking: {
        /** Whose those are, by their ids. Null if they all ask. */
        people: (roomId: string, extension: Pick<RoomExtension, 'id'>): readonly string[] | null => {
          const decision = lastDecision(roomId, extension)
          return decision && isTaking(decision) && mayRunHere(decision) ? decision.takes!.people : null
        },
        /** `source`, `version` and `people` are what the person was shown. */
        allow: async (roomId: string, extension: RoomExtension, {source, version, people}: {source: string} & Pick<Takes, 'version' | 'people'>) => {
          const hash = await hashOf(source)
          const now = decisionOnVersion(roomId, extension)
          if (!now || now.hash !== hash || !mayRunHere(now) || !people.length || !hasVersion(roomId, extension)) throw new Error('This has changed meanwhile. Look at it again.')
          const takes = {people: [...people].sort(), version}
          checkLength(copy.extensions.map(each => plain(each === now ? {...each, takes} : each)))
          decide(now.id, () => ({takes, asks: switchedOn({offs: now.asks ?? {}}), changes: now.changes + 1}), {}, {keepFirst: true})
        },
        stop: (roomId: string, extension: Pick<RoomExtension, 'id'>) => { if (lastDecision(roomId, extension)) decide(idOf(roomId, extension), askingAgain) },
        /** One that came like that, until they've been told on this device. */
        news: (roomId: string, extension: RoomExtension): {hash: string; from: OwnExtension['from']; before: string | null} | null => {
          const now = decisionOnVersion(roomId, extension)
          return now && isNews(now) ? {hash: now.hash, from: now.from, before: previousOf(now.id)?.hash ?? null} : null
        },
        told: (roomId: string, extension: RoomExtension, hash: string) => set({extensions: copy.extensions.map(each => (each.id === idOf(roomId, extension) && each.hash === hash ? {...each, told: hash} : each))}),
        /** To the version that they had before. The room has the new one, so theirs becomes one of their own, only for there, and the room's
         *  one is off for them. */
        goBack: async (roomId: string, extension: RoomExtension, name: string): Promise<void> => {
          const now = decisionOnVersion(roomId, extension)
          const previous = now && previousOf(now.id)
          const source = previous && await codeOf(previous.hash)
          if (!source || await hashOf(source) !== previous.hash) throw new Error('The version before isn’t on this device any more.')
          await put({name, source, rooms: [roomId], from: previous.from})
          own.ofRooms.turnOff(roomId, extension)
        },
      },
      /** The code that they agreed to, for as long as it's on. */
      approved: async (roomId: string, extension: RoomExtension): Promise<string | null> => {
        const decision = decisionOnVersion(roomId, extension)
        return decision && mayRunHere(decision) ? codeOf(decision.hash) : null
      },
      /** Whether this isn't the code that they turned on last for the same message. Only a server that swaps it does that. */
      isSwapped: async (roomId: string, extension: RoomExtension, source: string): Promise<boolean> => {
        const hash = decisionOnVersion(roomId, extension)?.hash
        return !!hash && hash !== await hashOf(source)
      },
    },
    /** Takes those that achat got stuck with out of use, on this device. Before `connect`, which starts the others. */
    stop: (keys: readonly string[]) => {
      const isStuck = ({id}: Kept) => keys.includes(keyOf(id)) || keys.includes(oldKeyOf(userId, id))
      if (copy.extensions.some(isStuck)) set({extensions: copy.extensions.map(each => (isStuck(each) ? {...each, stuck: true} : each))})
    },
  }
  return own
}
