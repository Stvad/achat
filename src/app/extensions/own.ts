import type {ChatApi, OwnExtension} from '@/chat/api'
import {dropCode, keepCode, PREFIX, readCode} from './approvals'
import type {ExtensionState} from './running'
import type {Runner} from './runner'

/** How long until a device looks again for code that hasn't arrived. */
const LOOK_AGAIN_MS = 5000

interface Kept extends OwnExtension {
  /** Where this device's copy of the code is. Null until it's here. */
  address: string | null
  /** achat got stuck while it ran, on this device. */
  stuck: boolean
}
/** What this device last took from the account, and runs. */
interface Copy {
  /** Of the list in the account, as `ownExtensions.version` gives them. */
  id: string
  revision: number
  extensions: readonly Kept[]
}

const read = (key: string): Copy | null => {
  try {
    return JSON.parse(localStorage.getItem(key) ?? 'null') as Copy | null // only achat writes there
  } catch {
    return null
  }
}

/**
 * The person's own extensions on this device. They're in the account, where the server can't read them or add any, so
 * what was agreed to on one device counts on all.
 *
 * The server can still hold a change back, or bring an older list. So a device keeps a copy, never takes anything
 * older, and goes on with its copy if the account has none. A device without a copy can't tell, and asks once.
 */
export const createOwn = ({userId, runner, safe, isOver}: {userId: string; runner: Runner; safe: boolean; isOver: () => boolean}) => {
  const place = `${PREFIX}own ${userId}`
  let copy = read(place)
  let chat: Pick<ChatApi, 'ownExtensions'> | null = null
  let last: Promise<unknown> = Promise.resolve()
  let lookAgain: ReturnType<typeof setTimeout> | undefined

  const keyOf = (id: string) => `own ${id}`
  const save = (next: Copy) => {
    localStorage.setItem(place, JSON.stringify(next))
    copy = next
  }
  const changeHere = (id: string, change: Partial<Kept>) => {
    if (copy) save({...copy, extensions: copy.extensions.map(each => (each.id === id ? {...each, ...change} : each))})
  }
  const run = () => {
    if (isOver()) return
    const wanted = (copy?.extensions ?? []).flatMap(({id, on, address, stuck, rooms}) =>
      (on && address && !stuck && !safe ? [[keyOf(id), {address, reach: {kind: 'person', rooms}}] as const] : []))
    runner.run('own', new Map(wanted))
  }

  const isOlder = (version: {id: string; revision: number}) => copy?.id === version.id && version.revision < copy.revision
  /** Takes over what's in the account now, one time after the other. */
  const take = (): Promise<void> => {
    const taken = last.then(async () => {
      const [list, version] = [chat?.ownExtensions.list(), chat?.ownExtensions.version()]
      if (!chat || !list || !version || isOlder(version)) return
      const {load} = chat.ownExtensions
      const before = copy?.extensions ?? []
      const extensions = await Promise.all(list.map(async (extension): Promise<Kept> => {
        const had = before.find(({id, hash}) => id === extension.id && hash === extension.hash)
        if (had?.address) return {...had, ...extension}
        const address = await load(extension).then(keepCode).then(kept => kept.address, () => null)
        return {...extension, address, stuck: false}
      }))
      const addresses = (those: readonly Kept[]) => new Set(those.flatMap(({address}) => address ?? []))
      const [had, has] = [addresses(before), addresses(extensions)]
      if (isOver()) return [...has].filter(address => !had.has(address)).forEach(dropCode)
      save({...version, extensions})
      ;[...had].filter(address => !has.has(address)).forEach(dropCode)
      run()
      clearTimeout(lookAgain)
      if (extensions.some(({address}) => !address)) lookAgain = setTimeout(() => void take(), LOOK_AGAIN_MS)
    })
    last = taken.catch(error => console.warn('Your extensions couldn’t be brought up to date', error))
    return taken
  }

  /** What another device put on, while this one hasn't been told that it may run it. */
  const asking = (): readonly OwnExtension[] | null => {
    const [list, version] = [chat?.ownExtensions.list(), chat?.ownExtensions.version()]
    return list && version && copy?.id !== version.id && list.some(({on}) => on) ? list : null
  }
  const follow = () => {
    const version = chat?.ownExtensions.version()
    if (!version || asking()) return
    if (copy?.id !== version.id || version.revision > copy.revision) void take().catch(() => {})
  }

  /** Changes the account's list, and takes the result over at once. */
  const change = async (act: (own: ChatApi['ownExtensions']) => Promise<void>) => {
    if (!chat) throw new Error('achat is still starting. Try again in a moment.')
    if (asking()) throw new Error('Look first at the extensions that you have on your other devices.')
    await act(chat.ownExtensions)
    await take()
  }

  return {
    connect: (connected: Pick<ChatApi, 'ownExtensions' | 'subscribe'>) => {
      chat = connected
      run() // from the copy, before the account's list is there
      follow()
      const stop = connected.subscribe(follow)
      return () => {
        stop()
        clearTimeout(lookAgain)
      }
    },
    /** Those that this device runs, or would. */
    list: (): readonly OwnExtension[] => copy?.extensions ?? [],
    state: (id: string): ExtensionState => {
      const extension = copy?.extensions.find(each => each.id === id)
      if (!extension?.on) return {kind: 'off'}
      if (extension.stuck) return {kind: 'stuck'}
      if (!extension.address) return {kind: 'missing'}
      return safe ? {kind: 'safe'} : runner.state(keyOf(id))
    },
    hasRun: (id: string) => runner.hasRun(keyOf(id)),
    code: async (id: string): Promise<string | null> => {
      const address = copy?.extensions.find(each => each.id === id)?.address
      return address ? readCode(address) : null
    },
    asking,
    /** The code of one that's asked about. */
    codeAsked: async (extension: OwnExtension) => chat!.ownExtensions.load(extension),
    accept: take,
    /** The account has no list, though this device has a copy: it was lost, or another app replaced it. */
    isLost: () => !!copy?.extensions.length && !!chat?.ownExtensions.list() && chat.ownExtensions.version() === null,
    saveAgain: () => change(async own => {
      for (const {id, name, rooms, on, address} of copy?.extensions ?? []) {
        const source = address && await readCode(address)
        if (!source) continue
        await own.put({name, source, rooms}, id)
        if (!on) await own.change(id, {on})
      }
    }),
    /** `source` is what the person was shown. With `id`, it's a new version of that one. */
    put: (extension: {name: string; source: string; rooms: readonly string[] | null}, id?: string) => change(own => own.put(extension, id)),
    turnOn: async (id: string) => {
      await change(own => own.change(id, {on: true}))
      changeHere(id, {stuck: false})
      run()
    },
    /** On this device at once, whether or not the others can be told. */
    turnOff: async (id: string) => {
      changeHere(id, {on: false})
      run()
      await change(own => own.change(id, {on: false})).catch((error: Error) => { throw new Error(`It’s off on this device, but your other devices couldn’t be told. ${error.message}`, {cause: error}) })
    },
    setRooms: (id: string, rooms: readonly string[] | null) => change(own => own.change(id, {rooms})),
    remove: (id: string) => change(own => own.remove(id)),
    /** Takes one that achat got stuck with out of use, on this device. */
    stop: (key: string) => copy?.extensions.forEach(({id}) => { if (keyOf(id) === key) changeHere(id, {stuck: true}) }),
  }
}
