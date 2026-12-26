import type {ChatApi, OwnExtension, OwnExtensionList} from '@/chat/api'
import {checkLength} from '@/chat/ownExtensions'
import {dropCode, keepCode, PREFIX, readCode} from './approvals'
import {isSame, merge} from './merge'
import type {Runner} from './runner'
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
const plain = ({id, name, hash, rooms, removed, changes, on, switches}: OwnExtension): OwnExtension => ({id, name, hash, rooms, removed, changes, on, switches})
const isThere = ({removed}: OwnExtension) => !removed

/**
 * The person's own extensions on this device. What's decided here counts here at once, also without a connection.
 * The account has them too, encrypted, where the server can't read them or add any. So what the person agreed to on
 * one device counts on all that follow the account's list, and each of them merges what it has with what's there.
 *
 * The server can still hold a change back, or bring an older list. Merging takes care of what this device knows, and
 * something it doesn't know isn't taken from an older list. A device that follows no list yet can't tell, and asks.
 */
export const createOwn = ({userId, runner, safe, isOver}: {userId: string; runner: Runner; safe: boolean; isOver: () => boolean}) => {
  const place = `${PREFIX}own ${userId}`
  let copy = read(place)
  let chat: Pick<ChatApi, 'ownExtensions'> | null = null

  const keyOf = (id: string) => `own ${id}`
  const run = () => runner.run('own', new Map(copy.extensions.flatMap(({id, on, removed, stuck, unseen, hash, rooms}) =>
    (on && !removed && !stuck && !unseen && !safe && copy.code[hash] ? [[keyOf(id), {address: copy.code[hash], reach: {kind: 'person', rooms}}] as const] : []))))
  /** Counts at once. Throws if it couldn't be kept for the next start. */
  const set = (change: Partial<Copy>) => {
    if (isOver()) throw new Error('achat was closed meanwhile.') // and someone may have signed out
    const next = {...copy, ...change}
    const used = new Set(next.extensions.filter(isThere).map(({hash}) => hash))
    const before = Object.values(copy.code)
    copy = {...next, code: Object.fromEntries(Object.entries(next.code).filter(([hash]) => used.has(hash)))}
    const needed = new Set(Object.values(copy.code))
    run()
    localStorage.setItem(place, JSON.stringify(copy))
    before.filter(address => !needed.has(address)).forEach(dropCode)
  }

  const account = () => chat?.ownExtensions.list()
  /** What the account has that the person hasn't agreed to on this device. */
  const asking = (): OwnExtensionList | null => {
    const list = account()
    return list && list.id !== copy.follows?.id && list.items.some(isThere) ? {...list, items: list.items.filter(isThere)} : null
  }
  const inList = (list: OwnExtensionList | null, {id}: OwnExtension) => list?.items.find(each => each.id === id)
  /** What the person hasn't decided about here isn't told as if they had. */
  const isAhead = (list: OwnExtensionList | null) => copy.extensions.some(extension => !isSame(extension, inList(list, extension)) && !(extension.unseen && !inList(list, extension)))

  /** `seen` are those whose code the person could look at. Null if they agreed to the list before. */
  const takeIn = (list: OwnExtensionList, seen: ReadonlySet<string> | null = null) => {
    const {follows} = copy
    const isUnseen = (one: OwnExtension) => seen !== null && isThere(one) && !seen.has(one.id)
    const isOld = follows?.id === list.id && list.revision < follows.revision
    const known = copy.extensions.map((mine): Kept => {
      const theirs = list.items.find(({id}) => id === mine.id)
      const both = theirs ? merge(mine, theirs) : mine
      const isNew = both.hash !== mine.hash
      return {...both, stuck: mine.stuck && !isNew, unseen: isNew ? isUnseen(both) : mine.unseen}
    })
    // One in an older list that this device doesn't know is from another device that hadn't heard of the newer one, unless
    // the server made that list up from old ones. So it's kept, but the person decides.
    const more = list.items.filter(({id}) => !copy.extensions.some(mine => mine.id === id)).map((theirs): Kept => ({...theirs, stuck: false, unseen: isUnseen(theirs) || (isOld && isThere(theirs))}))
    const next = {follows: isOld ? follows : {id: list.id, revision: list.revision}, extensions: [...known, ...more]}
    if (JSON.stringify(next) !== JSON.stringify({follows, extensions: copy.extensions})) set(next)
  }

  let looked = false
  /** The browser can lose one part of its storage and keep another. */
  const dropLost = async () => {
    const kept = await Promise.all(Object.entries(copy.code).map(async ([hash, address]) => [hash, address, await readCode(address)] as const))
    const lost = kept.filter(([hash, address, source]) => source === null && copy.code[hash] === address).map(([hash]) => hash)
    if (lost.length) set({code: Object.fromEntries(Object.entries(copy.code).filter(([hash]) => !lost.includes(hash)))})
  }
  const missing = () => [...new Set(copy.extensions.filter(extension => isThere(extension) && !copy.code[extension.hash]).map(({hash}) => hash))]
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
    const next = () => copy.extensions.find(extension => isThere(extension) && copy.code[extension.hash] && !saved.has(extension.hash))?.hash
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
      if (isOver() || (now && !isOurs && now.items.some(isThere))) return null // to be asked about first
      const isNewest = isOurs && now !== null && now.revision >= copy.follows!.revision
      if (now && isOurs) takeIn(now)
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
    set({follows: {id: now.id, revision: now.revision}, leftOver: [...new Set([...copy.leftOver, ...list?.items.filter(isThere).map(({hash}) => hash) ?? []])]})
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
    if (list && list.id === copy.follows?.id) takeIn(list)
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
  const decide = (id: string, change: (now: Kept) => Partial<Kept>, code: Record<string, string> = {}) => {
    const now = copy.extensions.find(each => each.id === id) ?? {id, name: '', hash: '', rooms: null, removed: false, changes: 0, on: false, switches: 0, stuck: false, unseen: false}
    waits = 0
    try {
      set({code: {...copy.code, ...code}, extensions: [...copy.extensions.filter(each => each !== now), {...now, ...change(now)}]})
    } finally {
      void sync()
    }
  }
  const switchTo = (on: boolean) => (now: Kept) => (now.on === on ? {} : {on, switches: now.switches + 1})

  return {
    connect: (connected: Pick<ChatApi, 'ownExtensions' | 'subscribe'>) => {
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
    list: (): readonly OwnExtension[] => copy.extensions.filter(isThere),
    /** With those that were removed. */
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
    settled: async () => { while (going) await going },
    /** Null when there's nothing to agree to. */
    asking,
    isPutOff: () => copy.notNow === account()?.id,
    putOff: () => set({notNow: account()?.id ?? null}),
    /** The code of one that's asked about. */
    codeAsked: async (hash: string) => chat!.ownExtensions.load(hash),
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
      checkLength([...copy.extensions.map(plain), {id, name, hash: '0'.repeat(64), rooms, removed: false, changes: 1, on: true, switches: 1}])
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
    /** Takes those that achat got stuck with out of use, on this device. Before `connect`, which starts the others. */
    stop: (keys: readonly string[]) => {
      if (copy.extensions.some(({id}) => keys.includes(keyOf(id)))) set({extensions: copy.extensions.map(each => (keys.includes(keyOf(each.id)) ? {...each, stuck: true} : each))})
    },
  }
}
