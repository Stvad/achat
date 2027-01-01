import type {CameVersion, ChatApi, OwnExtension, OwnExtensionList, RoomExtension} from '@/chat/api'
import {hashOf} from '@/chat/hash'
import {Gone} from '@/chat/codeFiles'
import {checkLength, isLong} from '@/chat/ownExtensions'
import {beginningOf, readClaims} from '../../../shared/extension'
import {newMessagesFacet} from '../extensionPoints'
import {dropCode, keepCode, PREFIX, readCode} from './code'
import {hasAgreedCode, hasNews, hasPlace, idOf, isOwn, isThere, isUntold, isWaiting, keepsCopy, knownHash, mayRunHere, NOWHERE, plain, previousFor, read, stillAnswering, UNKNOWN, untold, type Copy, type InsteadOf, type Kept, type Previous} from './kept'
import {createLooks} from './looks'
import {askedAgain, asTold, isOn, isSame, isTaking, merge, switchedOff, switchedOn, timesOf, wasSwitchedOffSince} from './merge'
import {forgetOldDecisions, oldDecisions, oldKeyOf} from './oldDecisions'
import type {Runner, Wanted} from './runner'
import type {ExtensionState} from './running'
import {readTaken, type Asked} from './taking'

export type {InsteadOf} from './kept'

/** How long until a device tries again to get or tell something. Twice as long each time. */
const TRY_AGAIN_MS = 5000
const LONGEST_WAIT_MS = 10 * 60_000
const MOST_OF_NAME = 60
/** After so many versions that nobody looked at, the next one asks. */
const MOST_UNTOLD = 10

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
  /** Where the account keeps code of one that a room carries. Nowhere if it's short: then the room's message has it. */
  const placeFor = (source: string) => (isLong(source) ? crypto.randomUUID() : '')
  const wanted = (extensions: readonly Kept[], kind: Wanted['reach']['kind']) => new Map<string, Wanted>(safe ? [] : extensions
    .filter(extension => mayRunHere(extension) && copy.code[extension.hash]).map(({id, hash, rooms}) => [keyOf(id), {address: copy.code[hash], reach: {kind, rooms}}]))
  const lastDecision = (roomId: string, extension: Pick<RoomExtension, 'id'>) => copy.extensions.find(({id}) => id === idOf(roomId, extension))
  /** What they decided about exactly this version. */
  const decisionOnVersion = (roomId: string, extension: Pick<RoomExtension, 'id' | 'eventId'>) => {
    const decision = lastDecision(roomId, extension)
    return decision?.carried!.eventId === extension.eventId ? decision : undefined
  }
  /** What the rooms that were opened carry. */
  const carriedBy = new Map<string, readonly RoomExtension[]>()
  const decidedIn = (roomId: string) => carriedBy.get(roomId)?.flatMap(extension => decisionOnVersion(roomId, extension) ?? []) ?? []
  /** The person's own of exactly this code that's on there. Then the room's one waits, or they'd have everything twice. */
  const ownThere = (roomId: string, {hash}: Pick<OwnExtension, 'hash'>) =>
    copy.extensions.find(each => isOwn(each) && each.hash === hash && mayRunHere(each) && (each.rooms?.includes(roomId) ?? true))
  /** Those of rooms that are on and have the same code there as one of the person's own, which is then for `rooms`. */
  const waitingFor = (own: OwnExtension | undefined, rooms: readonly string[] | null) => copy.extensions.filter(({carried, hash, offs}) =>
    own && carried && isOn({offs}) && hash === own.hash && [own.rooms, rooms].every(those => those?.includes(carried.roomId) ?? true))
  const run = () => {
    runner.run('own', wanted(copy.extensions.filter(isOwn), 'person'))
    for (const roomId of carriedBy.keys()) runner.run(roomId, wanted(decidedIn(roomId).filter(decision => !ownThere(roomId, decision)), 'room'))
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
  /** What the person hasn't decided about here isn't told as if they had. With `isForNow`, without what has to wait. */
  const isAhead = (list: OwnExtensionList | null, isForNow = false) => copy.extensions.some(extension => !isSame(extension, inList(list, extension)) && !(extension.unseen && !inList(list, extension)) && !(isForNow && isHeldBack(list, extension)))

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
  /** By hash: code that the server had as a file and lost. It comes back once another device that has it is opened (`saveCode`). */
  const lost = new Set<string>()
  const noting = async (hash: string, loading: Promise<string>): Promise<string> => {
    try {
      const source = await loading
      lost.delete(hash)
      return source
    } catch (error) {
      if (error instanceof Gone) lost.add(hash)
      throw error
    }
  }
  const fetchCode = async ({load}: ChatApi['ownExtensions']) => {
    for (const extension of missing()) {
      const source = await noting(extension.hash, load(extension)).catch(() => null)
      if (source !== null) await withCopy(source, addCopy)
    }
  }
  /** Where this device saved code since achat started. The account can take a moment to have it. */
  const saved = new Set<string>()
  /** Puts code into the account that isn't there, though this device has it. Another device may have taken it away
   *  without knowing that it's needed again, or the server has lost the file. */
  const saveCode = async ({isKept, save}: ChatApi['ownExtensions'], list: OwnExtensionList | null) => {
    const next = () => copy.extensions.find(extension => hasPlace(extension) && copy.code[extension.hash] && !saved.has(extension.at) && !inBackground.has(extension.at))
    for (let extension = next(); extension; extension = next()) {
      const {hash, at} = extension
      const source = await codeOf(hash)
      const work = async () => {
        if (!copy.code[hash]) return // not needed any more, for now
        if (!await isKept({at, hash}).catch(() => false) && source !== null) await save(at, source)
        saved.add(at)
      }
      if (inList(list, extension)?.at === at || isLong(source ?? '')) goOnLater(at, work)
      else await work()
    }
    return next
  }
  /** By the place in the account: what's looked after, or going out as a file, which can take minutes. What's decided meanwhile doesn't wait for that. */
  const inBackground = new Map<string, Promise<void>>()
  let lastInBackground = Promise.resolve()
  const goOnLater = (at: string, work: () => Promise<void>) => {
    lastInBackground = lastInBackground.then(() => (isOver() ? undefined : work())).catch(error => console.warn('The code of an extension couldn’t be saved', error)).then(() => {
      inBackground.delete(at)
      const list = account()
      if (!isOver() && list !== undefined && saved.has(at) && isAhead(list)) void sync()
    })
    inBackground.set(at, lastInBackground)
  }
  /** Nobody is told of a version whose code is still on its way. Unless it's off: that can't wait, and it needs no code. */
  const isHeldBack = (list: OwnExtensionList | null, extension: Kept) => inBackground.has(extension.at) && isOn(extension) && inList(list, extension)?.at !== extension.at
  const tell = async (own: ChatApi['ownExtensions'], list: OwnExtensionList | null) => {
    let told: OwnExtensionList | null = null
    const unsaved = await saveCode(own, list)
    await own.update(now => {
      told = null
      const isOurs = now?.id === copy.follows?.id
      if (isOver() || (now && !isOurs && now.items.some(hasAgreedCode))) return null // to be asked about first
      const isNewest = isOurs && now !== null && now.revision >= copy.follows!.revision
      if (now) takeIn(now)
      if (!isAhead(now, true)) return null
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
      return told = {id, revision: Math.max(isOurs && now ? now.revision : 0, revision) + 1, items: copy.extensions.filter(extension => !extension.unseen || (isNewest && inList(now, extension))).flatMap(extension => (isHeldBack(now, extension) ? inList(now, extension) ?? [] : plain(extension)))}
    })
    const now = told as OwnExtensionList | null
    if (!now) return
    set({follows: {id: now.id, revision: now.revision}, leftOver: [...new Set([...copy.leftOver, ...list?.items.filter(hasPlace).map(({at}) => at) ?? []])]})
  }
  const clearUp = async (own: ChatApi['ownExtensions'], list: OwnExtensionList | null) => {
    if (!copy.leftOver.length) return
    const used = new Set([...copy.extensions, ...list?.items ?? []].filter(isThere).map(({at}) => at))
    for (const at of copy.leftOver) if (!used.has(at)) await own.forget(at)
    set({leftOver: []})
  }

  /** From the account if that has it, or from the room, if it's still what the person agreed to. */
  const loadCarried = async ({roomExtensions, ownExtensions}: Pick<ChatApi, 'roomExtensions' | 'ownExtensions'>, {carried, hash, at}: Pick<OwnExtension, 'carried' | 'hash' | 'at'>) => {
    const own = at ? await ownExtensions.load({at, hash}).catch(() => null) : null
    if (own !== null) return own
    const {source} = await roomExtensions.load(carried!.roomId, {...carried!, addedBy: ''})
    if (await hashOf(source) !== hash) throw new Error('The server has other code than what was turned on.')
    return source
  }
  /** What was turned on elsewhere, or lost here, in the rooms that were opened. */
  const missingInRooms = () => [...carriedBy.keys()].flatMap(decidedIn).filter(decision => mayRunHere(decision) && !copy.code[decision.hash])
  /** By decision. */
  const fetching = new Map<string, Promise<void>>()
  /** Nothing waits for it, because a room's server can take its time, and an off has to get to the other devices. */
  const fetchInRooms = (from: Pick<ChatApi, 'roomExtensions' | 'ownExtensions'>) => missingInRooms().filter(({id}) => !fetching.has(id)).forEach(decision => {
    fetching.set(decision.id, noting(decision.hash, loadCarried(from, decision)).then(source => withCopy(source, addCopy))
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
    hasHeard = true
    lookForTaken()
    if (!looked) {
      looked = true
      await dropLost()
      await clearUp(own, list)
    }
    await fetchCode(own)
    if (isAhead(list)) await tell(own, list)
    else await saveCode(own, list)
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
      const extensions = known ? rest.map(each => (each.id === id ? after : each)) : [...rest, after]
      if (keepFirst) checkLength(extensions.map(plain))
      set({code: {...copy.code, ...code}, extensions}, keepFirst)
    } finally {
      void sync()
    }
  }
  const on = (now: Kept) => ({offs: switchedOn(now)})
  /** Also if it's off already: someone may have turned it on elsewhere, and that can come later. */
  const off = (now: Kept) => ({offs: switchedOff(now, copy.device)})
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
  /** Whether the next version of this needn't ask, as far as that depends on what was decided. */
  const mayTake = (decision: Kept): decision is Kept & Required<Pick<Kept, 'takes' | 'version'>> => isTaking(decision) && mayRunHere(decision) && !!decision.version && untold(decision).length < MOST_UNTOLD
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
    if (!copy.code[before.hash]) await loadCarried(chat!, before).then(source => withCopy(source, addCopy)).catch(() => {})
    await hearNewest()
    await withCopy(code.source, (hash, address) => {
      const now = lastDecision(roomId, extension)
      const isSo = !!now && !isLate() && mayTake(now) && now.version === before.version && now.takes!.people.includes(code.writer.id) && hasVersion(roomId, extension)
      // Decided meanwhile, or there's another one by now. Or it came before and they went back from it: its mark says that they know it.
      // Or achat got stuck in it here.
      if (!isSo || now.came?.some(each => each.version === code.version) || now.stuckIn === hash) return
      const {id, eventId} = extension
      const [by, name] = [code.writer.id, beginningOf(code.writtenBy, MOST_OF_NAME)]
      const next = {carried: {roomId, id, eventId}, hash, at: placeFor(code.source), version: code.version, came: [...now.came ?? [], {version: code.version, eventId, nth: now.changes + 1, hash, by, name}], from: {id: by, name, isChanged: false, isSure: true}, changes: now.changes + 1}
      decide(now.id, () => ({...next, previous: previousFor(now, next)}), {[hash]: address}, {keepFirst: true})
    })
  }
  const looks = createLooks(() => { if (!isOver()) run() })
  /** Looks at each new version that needn't ask, in the rooms that were opened. If it isn't certain, it asks. */
  const lookForTaken = () => {
    if (safe || !chat || !hasHeard || isOver()) return
    for (const [roomId, carried] of carriedBy) for (const extension of carried) {
      const decision = lastDecision(roomId, extension)
      if (!decision || decision.carried!.eventId === extension.eventId || !mayTake(decision)) continue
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

  /** `source` is what the person was shown, now or when they agreed to it before. With `id`, it's a new version of that one,
   *  as it was on the screen (`onto`): another device can have removed it or changed where it counts. With `isOff`, it's there but
   *  doesn't run. */
  const put = async ({name, source, rooms, from = null, isOff = false}: {name: string; source: string; rooms: readonly string[] | null; from?: OwnExtension['from']; isOff?: boolean}, id: string = crypto.randomUUID(), onto?: Pick<OwnExtension, 'changes'>) => {
    if (!name || !source.trim()) throw new Error('There’s no code, or it has no name.')
    checkLength(source)
    checkLength([...copy.extensions.map(plain), {id, carried: null, name, from, hash: '0'.repeat(64), at: id, rooms, removed: false, changes: 1, offs: {}}])
    const at = crypto.randomUUID()
    await withCopy(source, (hash, address) => {
      const before = copy.extensions.find(each => each.id === id)
      if (onto && before?.changes !== onto.changes) throw new Error('This has changed meanwhile. Look at it again.')
      decide(id, now => ({previous: previousFor(now, {hash, carried: null}), name, from, hash, at, rooms, removed: false, changes: now.changes + 1, stuck: false, stuckIn: now.stuckIn === hash && !isOff ? null : now.stuckIn, unseen: false, ...(isOff ? off(now) : on(now))}), {[hash]: address},
        {offToo: before?.hash === hash ? [] : waitingFor(before, rooms)}) // or they'd work there beside the new version
    })
  }
  /** What they can go back to in one step. */
  const previousOf = (id: string) => {
    const previous = copy.extensions.find(each => each.id === id)?.previous
    return previous && copy.code[previous.hash] ? previous : null
  }

  /** The code of the version before, which they had agreed to. */
  const sourceBefore = async (id: string) => {
    const previous = previousOf(id)
    const source = previous && await codeOf(previous.hash)
    if (!source || await hashOf(source) !== previous.hash) throw new Error('The version before isn’t on this device any more.')
    return {...previous, source}
  }
  /** Also for one that was never on, so that it isn't asked about again. Without a hash if they never agreed to
   *  this version, or code that they refused could be on by another device's word. */
  const turnOffIn = (roomId: string, extension: Pick<RoomExtension, 'id' | 'eventId'>) => {
    const {id, eventId} = extension
    const isDecided = !!decisionOnVersion(roomId, extension)
    decide(idOf(roomId, extension), now => ({
      carried: {roomId, id, eventId}, rooms: [roomId], stuck: false, unseen: false,
      ...off(now), ...(!isDecided && {from: null, hash: '', at: '', version: undefined, takes: null, changes: now.changes + 1}),
    }))
  }

  return {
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
    state: (id: string): ExtensionState => {
      const extension = copy.extensions.find(each => each.id === id)
      if (!extension || !isOn(extension)) return {kind: extension?.unseen ? 'new' : 'off'}
      if (extension.stuck) return {kind: 'stuck'}
      if (!copy.code[extension.hash]) return {kind: lost.has(extension.hash) ? 'lost' : 'missing'}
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
    /** The hash of the last code that they know, if it's here, for comparing. */
    agreedHash: (id: string): string | null => {
      const extension = copy.extensions.find(each => each.id === id)
      const hash = extension ? knownHash(extension) : null
      return hash !== null && hash in copy.code ? hash : null
    },
    /** Resolves once this device and the account have told each other what they could. */
    settled: async () => {
      do await Promise.all([going, ...fetching.values(), ...inBackground.values(), looks.settled()])
      while (going || fetching.size || inBackground.size)
    },
    /** Null when there's nothing to agree to. */
    asking,
    /** Whether this device followed a list of the account before. That can get another one, and then it asks again. */
    hasFollowed: () => (copy.follows?.revision ?? 0) > 0,
    isPutOff: () => copy.notNow === account()?.id,
    putOff: ({id}: OwnExtensionList) => set({notNow: id}),
    /** The code of one that's asked about. */
    codeAsked: async (extension: OwnExtension) => (extension.carried ? loadCarried(chat!, extension) : chat!.ownExtensions.load(extension)),
    /** `shown` is what the person was shown, and `seen` the ids of those whose code was there. */
    accept: async (shown: OwnExtensionList, seen: ReadonlySet<string>) => {
      const list = account()
      if (!list || JSON.stringify(asking()) !== JSON.stringify(shown)) throw new Error('This has changed meanwhile. Look at it again.')
      takeIn(list, seen)
      // Only what they were shown, and not what came in between.
      const isShown = ({id, hash}: Kept) => seen.has(id) && list.items.some(each => each.id === id && each.hash === hash)
      if (copy.extensions.some(each => isShown(each) && isUntold(each))) set({extensions: copy.extensions.map(each => (isShown(each) ? {...each, ...toldOf(each, ({hash}) => hash === each.hash)} : each))})
      await sync()
    },
    /** Whether the other devices don't know yet of something that was decided here. */
    isUntold: () => copy.extensions.length > 0 && (asking() !== null || account() === undefined || isAhead(account()!)),
    put,
    /** What `goBack` brings back, if its code is here. */
    previous: (id: string): Pick<Previous, 'hash' | 'wasOff'> | null => previousOf(id),
    /** Puts the version before in the place of the one that's there, which is the one before then. It's off if it was. */
    goBack: async (id: string) => {
      const now = copy.extensions.find(each => each.id === id)
      const {source, name, from, wasOff: isOff} = await sourceBefore(id)
      await put({name, source, rooms: now!.rooms, from, isOff}, id, now)
    },
    /** The rooms where one of the room's goes off with the next version of this, if that's for `rooms`. */
    waitingIn: (id: string, rooms: readonly string[] | null = null): readonly string[] => waitingFor(copy.extensions.find(each => each.id === id), rooms).map(({carried}) => carried!.roomId),
    /** `offered` is what was on the screen: another device can bring a new version under a finger. `read` is the hash of the code that
     *  the person was shown, for one that's `new` here. */
    turnOn: ({id, hash, rooms}: Pick<OwnExtension, 'id' | 'hash' | 'rooms'>, read?: string) => decide(id, now => {
      if (now.hash !== hash || JSON.stringify(now.rooms) !== JSON.stringify(rooms) || (now.unseen && hash !== read)) throw new Error('This has changed meanwhile. Look at it again.')
      return {stuck: false, stuckIn: now.stuckIn === hash ? null : now.stuckIn, unseen: false, ...on(now)}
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
        if (decision.carried!.eventId !== extension.eventId) return {kind: looks.isGoing(decision.id, extension.eventId) ? 'starting' : 'changed'}
        if (!isOn(decision) || !hasAgreedCode(decision)) return {kind: 'off'}
        if (decision.unseen || isWaiting(decision)) return {kind: 'new'}
        if (decision.stuck) return {kind: 'stuck'}
        if (!copy.code[decision.hash]) return {kind: lost.has(decision.hash) ? 'lost' : 'missing'}
        if (safe) return {kind: 'safe'}
        const mine = ownThere(roomId, decision)
        const state = runner.state(keyOf((mine ?? decision).id))
        return mine && ['on', 'starting'].includes(state.kind) ? {kind: 'own'} : state // or it would be said to be on while neither runs
      },
      /** The id of what runs for it there: the person's own of the same code, or itself. */
      worksAs: (roomId: string, extension: RoomExtension): string => {
        const decision = decisionOnVersion(roomId, extension)
        return (decision && ownThere(roomId, decision)?.id) ?? idOf(roomId, extension)
      },
      /** The rooms where one of the person's own is on as the room's one too, which goes on once theirs is off. */
      alsoIn: (id: string): readonly string[] => copy.extensions.filter(each => {
        if (!each.carried || !mayRunHere(each)) return false
        const {roomId, id: there, eventId} = each.carried
        const isStillThere = carriedBy.get(roomId)?.some(one => one.id === there && one.eventId === eventId) ?? true // not known before it was opened
        return isStillThere && ownThere(roomId, each)?.id === id
      }).map(({carried}) => carried!.roomId),
      hasRun: (roomId: string, extension: RoomExtension) => runner.hasRun(keyOf(idOf(roomId, extension))),
      hasRunOther: (roomId: string, extension: RoomExtension) => runner.hasRunOther(keyOf(idOf(roomId, extension))),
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
      /** What they had on until the room got this version, to compare it with: the last code that they know. Null if that was off, or they
       *  never looked at it. `isOwn` if their own of that code works there, and goes on. `isLast` unless others came since. */
      agreedBefore: async (roomId: string, extension: RoomExtension): Promise<{eventId: string; source: string; hash: string; isOwn: boolean; isLast: boolean} | null> => {
        const decision = lastDecision(roomId, extension)
        if (!decision || decision.carried!.eventId === extension.eventId || !mayRunHere(decision)) return null
        const hash = knownHash(decision)
        const source = hash && await codeOf(hash)
        return source ? {eventId: decision.carried!.eventId, source, hash: hash!, isOwn: ownThere(roomId, {hash: hash!}) !== undefined, isLast: !hasNews(decision)} : null
      },
      /** Whether they said no to it, or had turned it off, in any version. */
      isRefused: (roomId: string, extension: Pick<RoomExtension, 'id'>): boolean => {
        const decision = lastDecision(roomId, extension)
        return !!decision && (!isOn(decision) || !hasAgreedCode(decision))
      },
      /** `source` is what the person was shown. `insteadOf` is one of their own that moves there, and `from` whose message they took it from.
       *  `version` is which one it is (`ExtensionCode`), and `isNext` if that surely comes after the one they have. Without either the next
       *  one asks again, and so it does once it was off. */
      turnOn: (roomId: string, {id, eventId}: RoomExtension, source: string, {insteadOf, from = null, version, isNext = false}: {insteadOf?: InsteadOf; from?: OwnExtension['from']; version?: string; isNext?: boolean} = {}): Promise<void> => withCopy(source, (hash, address) => {
        const about = {id: idOf(roomId, {id}), carried: {roomId, id, eventId}, hash, rooms: [roomId]}
        decide(about.id, now => {
          const isSame = now.hash === hash && now.carried?.eventId === eventId
          if (isSame && version && now.version && version !== now.version) throw new Error('For the same message, the server gives another version now than before. So achat can’t tell which one this is.')
          const next = {version: version ?? (isSame ? now.version : undefined), takes: isOn(now) && (isSame || (version && isNext)) ? now.takes ?? null : null}
          const at = isSame && now.at ? now.at : placeFor(source)
          const isChanged = !isSame || at !== now.at || next.version !== now.version || next.takes !== (now.takes ?? null)
          return {...about, at, stuck: false, stuckIn: now.stuckIn === hash ? null : now.stuckIn, unseen: false, waits: null, ...on(now), ...toldOf(now, each => each.hash === hash), ...(!isSame && {from}), ...(isChanged && {...next, changes: now.changes + 1})}
        }, {[hash]: address}, {keepFirst: true, insteadOf})
      }),
      turnOff: turnOffIn,
      /** New versions that needn't ask, for one that's on. */
      taking: {
        /** Whose those are, by their ids. Null if they all ask, also while this device asks about another list. */
        people: (roomId: string, extension: Pick<RoomExtension, 'id'>): readonly string[] | null => {
          const decision = lastDecision(roomId, extension)
          return decision && isTaking(decision) && mayRunHere(decision) && !asking() ? decision.takes!.people : null
        },
        /** Which version they turned on. Undefined if achat didn't keep that yet. With code that was used before, the server could say that
         *  it's an older one. */
        version: (roomId: string, extension: RoomExtension): string | undefined => decisionOnVersion(roomId, extension)?.version,
        /** `source`, `version` and `people` are what the person was shown. */
        allow: async (roomId: string, extension: RoomExtension, {source, version, people}: {source: string; version: string; people: readonly string[]}) => {
          const hash = await hashOf(source)
          const now = decisionOnVersion(roomId, extension)
          if (!now || now.hash !== hash || now.version !== version || !mayRunHere(now) || !people.length || !hasVersion(roomId, extension)) throw new Error('This has changed meanwhile. Look at it again.')
          const takes = {people: [...people].sort(), offs: timesOf(now.offs), asks: now.asks ?? {}}
          decide(now.id, () => ({takes, changes: now.changes + 1}), {}, {keepFirst: true})
        },
        /** Counted, and also gone from the content: an achat that doesn't know of the count keeps that. */
        stop: (roomId: string, extension: Pick<RoomExtension, 'id'>) => { if (lastDecision(roomId, extension)) decide(idOf(roomId, extension), now => ({asks: askedAgain(now, copy.device), ...(now.takes && {takes: null, changes: now.changes + 1})})) },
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
          if (!ownThere(roomId, {hash})) await put({name: readClaims(source).name ?? '', source, rooms: [roomId], from, isOff})
          turnOffIn(roomId, {id: extension.id, eventId: now!.carried!.eventId})
          decide(now!.id, each => toldOf(each, isAmong(shown)))
        },
      },
      /** The code that they agreed to, for as long as it's on. */
      approved: async (roomId: string, extension: RoomExtension): Promise<string | null> => {
        const decision = decisionOnVersion(roomId, extension)
        return decision && mayRunHere(decision) ? codeOf(decision.hash) : null
      },
      /** Whether this isn't the code, or not the version, that they turned on last for the same message. Only a server that swaps it does that. */
      isSwapped: async (roomId: string, extension: RoomExtension, source: string, version?: string): Promise<boolean> => {
        const decision = decisionOnVersion(roomId, extension)
        return !!decision?.hash && (decision.hash !== await hashOf(source) || !!(version && decision.version && version !== decision.version))
      },
    },
    /** Takes those that achat got stuck with out of use, on this device. Before `connect`, which starts the others. */
    stop: (keys: readonly string[]) => {
      const isStuck = ({id}: Kept) => keys.includes(keyOf(id)) || keys.includes(oldKeyOf(userId, id))
      if (copy.extensions.some(isStuck)) set({extensions: copy.extensions.map(each => (isStuck(each) ? {...each, stuck: true, stuckIn: each.hash} : each))})
    },
  }
}
