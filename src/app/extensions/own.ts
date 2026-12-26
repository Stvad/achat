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
}
const NOTHING: Copy = {follows: null, notNow: null, extensions: [], code: {}}

const read = (key: string): Copy => {
  try {
    return {...NOTHING, ...JSON.parse(localStorage.getItem(key) ?? '{}') as Partial<Copy>} // only achat writes there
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
    const [needed, rest] = [true, false].map(wanted => Object.entries(next.code).filter(([hash]) => used.has(hash) === wanted))
    copy = {...next, code: Object.fromEntries(needed)}
    run()
    localStorage.setItem(place, JSON.stringify(copy))
    rest.forEach(([, address]) => dropCode(address))
  }

  const account = () => chat?.ownExtensions.list()
  /** What the account has that the person hasn't agreed to on this device. */
  const asking = (): OwnExtensionList | null => {
    const list = account()
    return list && list.id !== copy.follows?.id && list.items.some(isThere) ? {...list, items: list.items.filter(isThere)} : null
  }
  const isAhead = (list: OwnExtensionList | null) => copy.extensions.some(extension => !isSame(extension, list?.items.find(({id}) => id === extension.id)))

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
    const more = isOld ? [] : list.items.filter(({id}) => !copy.extensions.some(mine => mine.id === id)).map((theirs): Kept => ({...theirs, stuck: false, unseen: isUnseen(theirs)}))
    const next = {follows: isOld ? follows : {id: list.id, revision: list.revision}, extensions: [...known, ...more]}
    if (JSON.stringify(next) !== JSON.stringify({follows, extensions: copy.extensions})) set(next)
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
  const tell = async (own: ChatApi['ownExtensions'], list: OwnExtensionList | null) => {
    const before = list?.items.filter(isThere).map(({hash}) => hash) ?? []
    const has = new Set(before)
    /** What the account's list would name without having it. More can be decided while this is being saved. */
    const unsaved = () => copy.extensions.find(extension => isThere(extension) && !has.has(extension.hash) && copy.code[extension.hash])?.hash
    for (let hash = unsaved(); hash !== undefined; hash = unsaved()) {
      const source = await readCode(copy.code[hash])
      if (source !== null) await own.save(source)
      has.add(hash)
    }
    let told: OwnExtensionList | null = null
    await own.update(now => {
      told = null
      if (isOver() || (now && now.id !== copy.follows?.id && now.items.some(isThere))) return null // to be asked about first
      if (now) takeIn(now)
      if (!isAhead(now)) return null
      if (unsaved() !== undefined) {
        again = true
        return null
      }
      return told = {id: copy.follows?.id ?? now?.id ?? crypto.randomUUID(), revision: Math.max(now?.revision ?? 0, copy.follows?.revision ?? 0) + 1, items: copy.extensions.map(plain)}
    })
    const now = told as OwnExtensionList | null
    if (!now) return
    set({follows: {id: now.id, revision: now.revision}})
    const used = new Set(now.items.filter(isThere).map(({hash}) => hash))
    for (const hash of before) if (!used.has(hash)) await own.forget(hash).catch(error => console.warn('The code of an extension is still kept', error))
  }

  let waits = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  let going: Promise<void> | null = null
  let again = false
  const once = async () => {
    const own = chat?.ownExtensions
    const list = account()
    if (!own || list === undefined || asking() || isOver()) return
    // One without anything in it says nothing to ask about, and is followed once this device has something to add.
    if (list && (list.id === copy.follows?.id || copy.extensions.length)) takeIn(list)
    await fetchCode(own)
    if (isAhead(list)) await tell(own, list)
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
      let seen: unknown = {}
      const follow = () => {
        const list = account()
        if (list === seen) return
        seen = list
        void sync()
      }
      follow()
      const stop = connected.subscribe(follow)
      return () => {
        stop()
        clearTimeout(timer)
        chat = null
      }
    },
    list: (): readonly OwnExtension[] => copy.extensions.filter(isThere),
    /** With those that were removed. */
    whole: (): readonly OwnExtension[] => copy.extensions,
    state: (id: string): ExtensionState => {
      const extension = copy.extensions.find(each => each.id === id)
      if (!extension?.on) return {kind: 'off'}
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
    isUntold: () => copy.extensions.length > 0 && !asking() && (account() === undefined || isAhead(account()!)),
    /** `source` is what the person was shown. With `id`, it's a new version of that one. */
    put: async ({name, source, rooms}: {name: string; source: string; rooms: readonly string[] | null}, id: string = crypto.randomUUID()) => {
      checkLength(source)
      const {hash, address} = await keepCode(source)
      try {
        decide(id, now => ({name, hash, rooms, removed: false, changes: now.changes + 1, stuck: false, unseen: false, ...switchTo(true)(now)}), copy.code[hash] ? {} : {[hash]: address})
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
