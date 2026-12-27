import type {ChatApi, OwnExtension, OwnExtensionList, RoomExtension} from '@/chat/api'
import {hashOf} from '@/chat/hash'
import {checkLength} from '@/chat/ownExtensions'
import {dropCode, forgetOldDecisions, keepCode, oldDecisions, PREFIX, readCode} from './code'
import {isSame, merge} from './merge'
import type {Runner, Wanted} from './runner'
import type {ExtensionState} from './running'

/** How long until a device tries again to get or tell something. Twice as long each time. */
const TRY_AGAIN_MS = 5000
const LONGEST_WAIT_MS = 10 * 60_000

interface Kept extends OwnExtension {
  /** achat got stuck while it ran, on this device. */
  stuck: boolean
  /** Its code wasn't there to look at when the person agreed to the others. */
  unseen: boolean
}
interface Copy {
  /** The account's list that the person agreed to follow on this device, as it was last seen. */
  follows: Pick<OwnExtensionList, 'id' | 'revision'> | null
  /** One that they don't want to be asked about. */
  notNow: string | null
  extensions: readonly Kept[]
  /** Where this device's copies of the code are, by hash. */
  code: Readonly<Record<string, string>>
  /** Hashes of code in the account that the list named no more. It goes at the next start, unless it's used again by
   *  then: at once, it could be what another device is just starting to use. */
  leftOver: readonly string[]
}
const NOTHING: Copy = {follows: null, notNow: null, extensions: [], code: {}, leftOver: []}

const read = (key: string): Copy => {
  try {
    const copy = JSON.parse(localStorage.getItem(key) ?? 'null') as Partial<Copy> | null // only achat writes there
    return copy && Array.isArray(copy.extensions) && copy.code ? {...NOTHING, ...copy} : NOTHING
  } catch {
    return NOTHING
  }
}
const plain = ({id, carried, name, hash, rooms, removed, changes, on, switches}: OwnExtension): OwnExtension => ({id, carried, name, hash, rooms, removed, changes, on, switches})
const isThere = ({removed}: OwnExtension) => !removed
const isOwn = ({carried}: OwnExtension) => carried === null
/** Whether there's code that the person agreed to, though it may be off now. */
const hasCode = ({removed, hash}: OwnExtension) => !removed && hash !== ''
const isAgreed = (extension: Kept) => hasCode(extension) && extension.on && !extension.stuck && !extension.unseen
/** One of a room that's off leaves no copy here. The room has the code. */
const needsCode = (extension: Kept) => (isOwn(extension) ? isThere(extension) : isAgreed(extension))
const OTHER_CODE = 'The server has other code than what was turned on.'
const UNKNOWN: Omit<Kept, 'id'> = {carried: null, name: '', hash: '', rooms: null, removed: false, changes: 0, on: false, switches: 0, stuck: false, unseen: false}
/** The id of what the person decided about a room's extension. Their own have a random one without a space. */
const idOf = (roomId: string, {id}: Pick<RoomExtension, 'id'>) => `${roomId} ${id}`

/**
 * The person's own extensions on this device, and what they decided about those of rooms. What's decided here counts here at once, also without a connection.
 * The account has them too, encrypted, where the server can't read them or add any. So what the person agreed to on
 * one device counts on all that follow the account's list, and each of them merges what it has with what's there.
 *
 * The server can still hold a change back, or bring an older list. Merging takes care of what this device knows, and
 * something it doesn't know isn't taken from an older list. A device that follows no list yet can't tell, and asks.
 */
export const createOwn = ({userId, runner, safe, isOver, onChange}: {
  userId: string
  runner: Runner
  safe: boolean
  isOver: () => boolean
  /** When what should run in rooms can have changed. */
  onChange: () => void
}) => {
  const place = `${PREFIX}own ${userId}`
  let copy = read(place)
  let chat: Pick<ChatApi, 'ownExtensions' | 'roomExtensions'> | null = null

  const keyOf = (id: string) => `own ${id}`
  const wanted = (extensions: readonly Kept[], kind: Wanted['reach']['kind']) => new Map<string, Wanted>(safe ? [] : extensions
    .filter(extension => isAgreed(extension) && copy.code[extension.hash]).map(({id, hash, rooms}) => [keyOf(id), {address: copy.code[hash], reach: {kind, rooms}}]))
  const run = () => {
    runner.run('own', wanted(copy.extensions.filter(isOwn), 'person'))
    onChange()
  }
  /** Counts at once. Throws if it couldn't be kept for the next start, and then `keepFirst` changes nothing. */
  const set = (change: Partial<Copy>, keepFirst = false) => {
    if (isOver()) throw new Error('achat was closed meanwhile.') // and someone may have signed out
    const next = {...copy, ...change}
    const used = new Set(next.extensions.filter(needsCode).map(({hash}) => hash))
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
    return list && list.id !== copy.follows?.id && list.items.some(hasCode) ? {...list, items: list.items.filter(hasCode)} : null
  }
  const inList = (list: OwnExtensionList | null, {id}: OwnExtension) => list?.items.find(each => each.id === id)
  /** What the person hasn't decided about here isn't told as if they had. */
  const isAhead = (list: OwnExtensionList | null) => copy.extensions.some(extension => !isSame(extension, inList(list, extension)) && !(extension.unseen && !inList(list, extension)))

  /** `seen` are those whose code the person could look at. Null if they agreed to the list before, or if there's no code
   *  in it. Then it can only say no, and isn't followed for that. */
  const takeIn = (list: OwnExtensionList, seen: ReadonlySet<string> | null = null) => {
    const {follows} = copy
    const isFollowed = follows?.id === list.id
    const isUnseen = (one: OwnExtension) => seen !== null && hasCode(one) && !seen.has(one.id)
    const isOld = isFollowed && list.revision < follows.revision
    const known = copy.extensions.map((mine): Kept => {
      const theirs = list.items.find(({id}) => id === mine.id)
      const both = theirs ? merge(mine, theirs) : mine
      const isNew = both.hash !== mine.hash
      return {...both, stuck: mine.stuck && !isNew, unseen: isNew ? isUnseen(both) : mine.unseen}
    })
    // One in an older list that this device doesn't know is from another device that hadn't heard of the newer one, unless
    // the server made that list up from old ones. So it's kept, but the person decides.
    const more = list.items.filter(({id}) => !copy.extensions.some(mine => mine.id === id)).map((theirs): Kept => ({...theirs, stuck: false, unseen: isUnseen(theirs) || (isOld && isThere(theirs))}))
    const next = {follows: isOld || (seen === null && !isFollowed) ? follows : {id: list.id, revision: list.revision}, extensions: [...known, ...more]}
    if (JSON.stringify(next) !== JSON.stringify({follows, extensions: copy.extensions})) set(next)
  }

  let looked = false
  /** The browser can lose one part of its storage and keep another. */
  const dropLost = async () => {
    const kept = await Promise.all(Object.entries(copy.code).map(async ([hash, address]) => [hash, address, await readCode(address)] as const))
    const lost = kept.filter(([hash, address, source]) => source === null && copy.code[hash] === address).map(([hash]) => hash)
    if (lost.length) set({code: Object.fromEntries(Object.entries(copy.code).filter(([hash]) => !lost.includes(hash)))})
  }
  const missing = () => [...new Set(copy.extensions.filter(extension => isOwn(extension) && isThere(extension) && !copy.code[extension.hash]).map(({hash}) => hash))]
  const fetchCode = async ({load}: ChatApi['ownExtensions']) => {
    for (const hash of missing()) {
      const kept = await load(hash).then(keepCode).catch(() => null)
      if (!kept) continue
      if (isOver() || copy.code[hash]) dropCode(kept.address)
      else set({code: {...copy.code, [hash]: kept.address}})
    }
  }
  /** What this device saved since achat started. The account can take a moment to have it. */
  const saved = new Set<string>()
  /** Puts code into the account that isn't there, though this device has it. Another device may have taken it away
   *  without knowing that it's needed again. */
  const saveCode = async ({load, save}: ChatApi['ownExtensions']) => {
    const next = () => copy.extensions.find(extension => isOwn(extension) && isThere(extension) && copy.code[extension.hash] && !saved.has(extension.hash))?.hash
    for (let hash = next(); hash !== undefined; hash = next()) {
      const isInAccount = await load(hash).then(() => true, () => false)
      if (!copy.code[hash]) continue // not needed any more, for now
      const source = isInAccount ? null : await readCode(copy.code[hash])
      if (source !== null) await save(source)
      saved.add(hash)
    }
    return next
  }
  const tell = async (own: ChatApi['ownExtensions'], list: OwnExtensionList | null) => {
    let told: OwnExtensionList | null = null
    const unsaved = await saveCode(own)
    await own.update(now => {
      told = null
      const isOurs = now?.id === copy.follows?.id
      if (isOver() || (now && !isOurs && now.items.some(hasCode))) return null // to be asked about first
      const isNewest = isOurs && now !== null && now.revision >= copy.follows!.revision
      if (now) takeIn(now)
      if (!isAhead(now)) return null
      if (unsaved() !== undefined) { // decided while this waited
        again = true
        return null
      }
      // Not the id of a list that nobody agreed to here, though it's empty: an older one with that id may have things in it.
      return told = {id: copy.follows?.id ?? crypto.randomUUID(), revision: Math.max(isOurs && now ? now.revision : 0, copy.follows?.revision ?? 0) + 1, items: copy.extensions.filter(extension => !extension.unseen || (isNewest && inList(now, extension))).map(plain)}
    })
    const now = told as OwnExtensionList | null
    if (!now) return
    set({follows: {id: now.id, revision: now.revision}, leftOver: [...new Set([...copy.leftOver, ...list?.items.filter(one => isOwn(one) && isThere(one)).map(({hash}) => hash) ?? []])]})
  }
  const clearUp = async (own: ChatApi['ownExtensions'], list: OwnExtensionList | null) => {
    if (!copy.leftOver.length) return
    const used = new Set([...copy.extensions, ...list?.items ?? []].filter(isThere).map(({hash}) => hash))
    for (const hash of copy.leftOver) if (!used.has(hash)) await own.forget(hash)
    set({leftOver: []})
  }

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
      const isDone = account() === undefined || asking() || (!missing().length && !isAhead(account()!))
      if (isDone) waits = 0
      else timer = setTimeout(() => void sync(), Math.min(TRY_AGAIN_MS * 2 ** waits++, LONGEST_WAIT_MS))
    })
    return going
  }

  /** What the person decides counts here at once. The other devices hear of it when they can. */
  const decide = (id: string, change: (now: Kept) => Partial<Kept>, code: Record<string, string> = {}, keepFirst = false) => {
    const now = copy.extensions.find(each => each.id === id) ?? {id, ...UNKNOWN}
    waits = 0
    try {
      set({code: {...copy.code, ...code}, extensions: [...copy.extensions.filter(each => each !== now), {...now, ...change(now)}]}, keepFirst)
    } finally {
      void sync()
    }
  }
  const switchTo = (on: boolean) => (now: Kept) => (now.on === on ? {} : {on, switches: now.switches + 1})

  const decisionOn = (roomId: string, extension: Pick<RoomExtension, 'id'>) => copy.extensions.find(({id}) => id === idOf(roomId, extension))
  /** What they decided about exactly this version. */
  const decidedOn = (roomId: string, extension: RoomExtension) => {
    const decision = decisionOn(roomId, extension)
    return decision?.carried!.eventId === extension.eventId ? decision : undefined
  }
  /** By hash. */
  const fetching = new Map<string, Promise<void>>()
  /** The code of what they turned on elsewhere, for the first time that the room is open here. */
  const fetchCarried = (roomId: string, extension: RoomExtension) => {
    const decision = decidedOn(roomId, extension)
    if (!chat || !decision || !isAgreed(decision) || copy.code[decision.hash] || fetching.has(decision.hash)) return
    const {hash} = decision
    const load = async ({roomExtensions}: Pick<ChatApi, 'roomExtensions'>) => {
      const {source} = await roomExtensions.load(roomId, extension)
      if (await hashOf(source) !== hash) throw new Error(OTHER_CODE)
      const {address} = await keepCode(source)
      if (!isOver() && !copy.code[hash]) set({code: {...copy.code, [hash]: address}})
      if (copy.code[hash] !== address) dropCode(address)
    }
    fetching.set(hash, load(chat).catch(error => console.warn('The code of a conversation’s extension couldn’t be fetched', error)).finally(() => fetching.delete(hash)))
  }
  const old = oldDecisions(userId).filter(({roomId, id}) => !decisionOn(roomId, {id}))
  try {
    if (old.length) set({
      extensions: [...copy.extensions, ...old.map(({roomId, id, eventId, hash, address, stuck}): Kept => ({
        ...UNKNOWN, id: idOf(roomId, {id}), carried: {roomId, id, eventId}, hash, rooms: [roomId], changes: 1, on: address !== null || stuck, switches: 1, stuck,
      }))],
      code: {...copy.code, ...Object.fromEntries(old.flatMap(({hash, address}) => (address ? [[hash, address]] : [])))},
    })
    forgetOldDecisions(userId)
  } catch (error) {
    console.warn('What was decided about extensions couldn’t be moved', error) // at the next start
  }

  return {
    connect: (connected: Pick<ChatApi, 'ownExtensions' | 'roomExtensions' | 'subscribe'>) => {
      chat = connected
      run() // from the copy, before the account's list is there
      let seen: string | undefined = ''
      const follow = () => {
        // Not whenever it's read again, or trying to change it would be a reason to try again.
        const list = JSON.stringify(account())
        if (list === seen) return
        seen = list
        void sync()
      }
      const onOnline = () => {
        waits = 0
        onChange()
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
      if (!extension?.on) return {kind: extension?.unseen ? 'new' : 'off'}
      if (extension.stuck) return {kind: 'stuck'}
      if (!copy.code[extension.hash]) return {kind: 'missing'}
      if (extension.unseen) return {kind: 'new'}
      return safe ? {kind: 'safe'} : runner.state(keyOf(id))
    },
    hasRun: (id: string) => runner.hasRun(keyOf(id)),
    code: async (hash: string): Promise<string | null> => (copy.code[hash] ? readCode(copy.code[hash]) : null),
    /** Resolves once this device and the account have told each other what they could. */
    settled: async () => { while (going || fetching.size) await Promise.all([going, ...fetching.values()]) },
    /** Null when there's nothing to agree to. */
    asking,
    isPutOff: () => copy.notNow === account()?.id,
    putOff: () => set({notNow: account()?.id ?? null}),
    /** The code of one that's asked about. */
    codeAsked: async ({carried, hash}: OwnExtension) => {
      if (!carried) return chat!.ownExtensions.load(hash)
      const {source} = await chat!.roomExtensions.load(carried.roomId, {...carried, addedBy: ''})
      if (await hashOf(source) !== hash) throw new Error(OTHER_CODE)
      return source
    },
    /** `shown` is what the person was shown, and `seen` the ids of those whose code was there. */
    accept: async (shown: OwnExtensionList, seen: ReadonlySet<string>) => {
      const list = account()
      if (!list || JSON.stringify(asking()) !== JSON.stringify(shown)) throw new Error('This has changed meanwhile. Look at it again.')
      takeIn(list, seen)
      await sync()
    },
    /** Whether the other devices don't know yet of something that was decided here. */
    isUntold: () => copy.extensions.length > 0 && (asking() !== null || account() === undefined || isAhead(account()!)),
    /** `source` is what the person was shown. With `id`, it's a new version of that one. */
    put: async ({name, source, rooms}: {name: string; source: string; rooms: readonly string[] | null}, id: string = crypto.randomUUID()) => {
      checkLength(source)
      checkLength([...copy.extensions.map(plain), {id, carried: null, name, hash: '0'.repeat(64), rooms, removed: false, changes: 1, on: true, switches: 1}])
      const {hash, address} = await keepCode(source)
      try {
        decide(id, now => ({name, hash, rooms, removed: false, changes: now.changes + 1, stuck: false, unseen: false, ...switchTo(true)(now)}), {[hash]: address})
      } finally {
        if (copy.code[hash] !== address) dropCode(address)
      }
    },
    /** `shown` is the hash of the code that the person was shown, for one that's `new` here. */
    turnOn: (id: string, shown?: string) => decide(id, now => {
      if (now.unseen && now.hash !== shown) throw new Error('This has changed meanwhile. Look at it again.')
      return {stuck: false, unseen: false, ...switchTo(true)(now)}
    }),
    turnOff: (id: string) => decide(id, switchTo(false)),
    setRooms: (id: string, rooms: readonly string[] | null) => decide(id, ({changes}) => ({rooms, changes: changes + 1})),
    remove: (id: string) => decide(id, now => ({name: '', hash: '', rooms: null, removed: true, changes: now.changes + 1, ...switchTo(false)(now)})),
    /** Those that a room carries, by what the person decided about them. */
    ofRooms: {
      /** Those that are on, in which room. */
      on: (): readonly NonNullable<OwnExtension['carried']>[] => copy.extensions.flatMap(extension => (extension.carried && extension.on && hasCode(extension) ? [extension.carried] : [])),
      state: (roomId: string, extension: RoomExtension): ExtensionState => {
        const decision = decisionOn(roomId, extension)
        if (!decision) return {kind: 'new'}
        if (decision.carried!.eventId !== extension.eventId) return {kind: 'changed'}
        if (decision.unseen) return {kind: 'new'}
        if (!decision.on || !hasCode(decision)) return {kind: 'off'}
        if (decision.stuck) return {kind: 'stuck'}
        if (!copy.code[decision.hash]) return {kind: 'missing'}
        return safe ? {kind: 'safe'} : runner.state(keyOf(decision.id))
      },
      hasRun: (roomId: string, extension: RoomExtension) => runner.hasRun(keyOf(idOf(roomId, extension))),
      /** Runs what the room carries and the person agreed to, and nothing else there. */
      run: (roomId: string, carried: readonly RoomExtension[]) => {
        runner.run(roomId, wanted(carried.flatMap(extension => decidedOn(roomId, extension) ?? []), 'room'))
        carried.forEach(extension => fetchCarried(roomId, extension))
      },
      /** `source` is what the person was shown. */
      turnOn: async (roomId: string, {id, eventId}: RoomExtension, source: string): Promise<void> => {
        const {hash, address} = await keepCode(source)
        try {
          const about = {id: idOf(roomId, {id}), carried: {roomId, id, eventId}, hash, rooms: [roomId]}
          checkLength([...copy.extensions.map(plain), {...UNKNOWN, ...about}])
          decide(about.id, now => ({
            ...about, stuck: false, unseen: false, ...switchTo(true)(now),
            changes: now.hash === hash && now.carried?.eventId === eventId ? now.changes : now.changes + 1,
          }), {[hash]: address}, true)
        } finally {
          if (copy.code[hash] !== address) dropCode(address)
        }
      },
      /** Also for one that was never on, so that it isn't asked about again. Without a hash if they never agreed to
       *  this version, or another device's word that the one before is on would count for it. */
      turnOff: (roomId: string, extension: RoomExtension) => {
        const {id, eventId} = extension
        const isDecided = !!decidedOn(roomId, extension)
        decide(idOf(roomId, extension), now => ({
          carried: {roomId, id, eventId}, rooms: [roomId], stuck: false, unseen: false, hash: isDecided ? now.hash : '', changes: isDecided ? now.changes : now.changes + 1,
          on: false, switches: isDecided && !now.on ? now.switches : now.switches + 1,
        }))
      },
      /** The code that they agreed to, for as long as it's on. */
      approved: async (roomId: string, extension: RoomExtension): Promise<string | null> => {
        const decision = decidedOn(roomId, extension)
        return decision && isAgreed(decision) && copy.code[decision.hash] ? readCode(copy.code[decision.hash]) : null
      },
      /** Whether this isn't the code that they turned on last for the same message. Only a server that swaps it does that. */
      isSwapped: async (roomId: string, extension: RoomExtension, source: string): Promise<boolean> => {
        const hash = decidedOn(roomId, extension)?.hash
        return !!hash && hash !== await hashOf(source)
      },
    },
    /** Takes those that achat got stuck with out of use, on this device. Before `connect`, which starts the others. */
    stop: (keys: readonly string[]) => {
      if (copy.extensions.some(({id}) => keys.includes(keyOf(id)))) set({extensions: copy.extensions.map(each => (keys.includes(keyOf(each.id)) ? {...each, stuck: true} : each))})
    },
  }
}
