import {vi} from 'vitest'
import type {ExtensionCode, ExtensionPicture, OwnExtensionList, RoomExtension} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {Gone} from '@/chat/codeFiles'
import {hashOf} from '@/chat/hash'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {readClaims} from '../../../shared/extension'
import {textLinksFacet} from '../extensionPoints'
import {createExtensions} from './running'

/** An account with its data, and devices that each have a storage of their own. One is in use at a time. */
export const createAccount = () => {
  /** Every list the account has had. The newest is the last. */
  const lists: (OwnExtensionList | null)[] = [null]
  const code = new Map<string, string>()
  /** What's beside the code there. */
  const pictures = new Map<string, readonly ExtensionPicture[]>()
  /** The code in the messages of a room, by the server's id. */
  const inRoom = new Map<string, string>()
  const server = {
    lists, code, pictures, inRoom,
    online: true,
    /** What happens between a device asking to change the list and that being done. Once. */
    meanwhile: async () => {},
    /** The next list is saved, but the device never hears that it was. */
    losesAnswer: false,
    /** Which list it shows. Normally the last one. */
    shows: null as OwnExtensionList | null | undefined,
    /** What a room carries by now, if that's not what the device in use was told when it opened. */
    carried: new Map<string, readonly RoomExtension[]>(),
    /** Ids of those in a room that have another version, which it can't say yet. */
    replaced: new Map<string, readonly string[]>(),
    /** What else is said about the code in a message, by the message's id. */
    about: new Map<string, Partial<ExtensionCode>>(),
    /** Where the code was a file that's deleted by now. */
    lost: new Set<string>(),
    /** What saving long code waits for. */
    uploading: Promise.resolve(),
    /** Rooms that anyone can join. */
    openToAll: new Set<string>(),
  }
  const listeners = new Set<() => void>()
  const shown = () => (server.shows === undefined ? lists.at(-1)! : server.shows)
  server.shows = undefined
  const need = () => { if (!server.online) throw new Error('You’re offline.') }
  /** What the device in use has heard. Offline, it goes on with that. */
  let heard: OwnExtensionList | null = null
  const hear = () => {
    if (server.online && JSON.stringify(heard) !== JSON.stringify(shown())) heard = structuredClone(shown())
    return heard
  }
  const inMessage = async (_: string, {eventId}: {eventId: string}): Promise<ExtensionCode> => {
    await Promise.resolve()
    need()
    const source = inRoom.get(eventId)
    if (source === undefined) throw new Error('not there')
    return {source, name: readClaims(source).name ?? source, hash: await hashOf(source), version: `version ${eventId}`, size: 1, isAsWritten: true, after: null, afterId: null, writtenBy: 'Bob', writer: {id: '@bob:x', mine: false}, encrypted: true, addedBy: null, mayStillChange: true, trustIssue: null, ...server.about.get(eventId)}
  }
  const chat = standIn({
    subscribe: (listener: () => void) => (listeners.add(listener), () => listeners.delete(listener)),
    ownExtensions: {
      list: hear,
      update: async make => {
        const {meanwhile} = server
        server.meanwhile = async () => {}
        await meanwhile()
        need()
        const next = make(hear())
        if (!next) return
        lists.push(structuredClone(next))
        server.shows = undefined
        hear()
        if (server.losesAnswer) {
          server.losesAnswer = false
          throw new Error('The connection was lost.')
        }
      },
      load: async ({at, hash}) => {
        await Promise.resolve()
        need()
        const source = code.get(at)
        if (server.lost.has(at)) throw new Gone()
        if (source === undefined || await hashOf(source) !== hash) throw new Error('hasn’t arrived')
        return source
      },
      isKept: async ({at, hash}) => {
        need()
        return !server.lost.has(at) && code.has(at) && await hashOf(code.get(at)!) === hash
      },
      pictures: async ({at, hash}) => {
        need()
        return code.has(at) && await hashOf(code.get(at)!) === hash ? pictures.get(at) ?? [] : null
      },
      save: async (at, source, _, shown) => {
        if (source.startsWith('long')) await server.uploading
        need()
        server.lost.delete(at)
        code.set(at, source)
        if (shown) pictures.set(at, shown)
      },
      forget: async at => void (code.delete(at), pictures.delete(at)), dropUnreadable: async () => {},
    },
    roomExtensions: {
      list: roomId => server.carried.get(roomId) ?? opened().get(roomId) ?? [],
      replaced: roomId => server.replaced.get(roomId) ?? [],
      ask: async roomId => {
        await Promise.resolve()
        need()
        return server.carried.get(roomId) ?? []
      },
      load: inMessage, look: inMessage,
    },
    roomSettings: {isOpenToAll: roomId => server.openToAll.has(roomId)},
    identities: {look: async () => ({trust: 'verified', unconfirmed: []})},
  })

  let close = () => {}
  let settled = async () => {}
  let opened: () => ReadonlyMap<string, readonly RoomExtension[]> = () => new Map()
  /** Until the device in use has done what it could. What was started then still has to load. */
  const settle = async () => {
    for (let i = 0; i < 3; i++) {
      await settled()
      await new Promise(resolve => setImmediate(resolve))
    }
  }
  const createDevice = () => {
    const [stored, kept] = [new Map<string, string>(), new Map<string, string>()]
    return {
      stored, kept,
      /** Every text of code that ran on it. */
      ran: new Set<string>(),
      open: async function ({safe = false, stuckIn = null as string | null} = {}) {
        close()
        if (stuckIn) stored.set('achat.extensions-running', JSON.stringify({running: [stuckIn], started: []}))
        vi.stubGlobal('localStorage', new Proxy({}, {
          ownKeys: () => [...stored.keys()], getOwnPropertyDescriptor: () => ({enumerable: true, configurable: true}),
          get: (_, name) => ({getItem: (key: string) => stored.get(key) ?? null, setItem: (key: string, value: string) => stored.set(key, value), removeItem: (key: string) => stored.delete(key)})[name as 'getItem'],
        }))
        vi.stubGlobal('caches', {
          open: async () => ({put: async (key: string, value: Response) => void kept.set(key, await value.text()), match: async (key: string) => (kept.has(key) ? new Response(kept.get(key)) : undefined), delete: async (key: string) => kept.delete(key)}),
          delete: async () => kept.clear(),
        })
        const extensions = createExtensions({runtime: resolveFacetRuntimeSync([]), userId: '@me:x', safe, load: async address => {
          const source = kept.get(address)!
          this.ran.add(source)
          if (source === 'can’t start') throw new Error('no')
          return {default: ({textLinksFacet: points}) => points.of({id: source, find: () => []})}
        }})
        opened = extensions.own.ofRooms.opened
        const disconnect = extensions.connect(chat)
        settled = extensions.own.settled
        close = () => {
          disconnect()
          extensions.dispose()
          close = () => {}
        }
        await settle()
        return {extensions, own: extensions.own, runs: (roomId: string | null = null) => extensions.layers.read(textLinksFacet, roomId).map(({id}) => id).sort()}
      },
    }
  }
  return {
    server, chat, createDevice, settle,
    /** The open device hears what changed. */
    tell: async () => {
      listeners.forEach(listener => listener())
      await settle()
    },
    close: () => close(),
  }
}

/** What a person said, in the order they said it, to judge by at the end what became of it. It knows nothing of how
 *  devices bring their lists together, or it would make the same mistakes. */
export const createRecord = () => {
  interface Said {
    device: unknown
    isOn?: boolean
    /** Of the code, or that it's gone. */
    hash?: string
  }
  const all = new Map<string, Said[]>()
  return {
    say: (device: unknown, id: string, said: Omit<Said, 'device'>) => void all.set(id, [...all.get(id) ?? [], {device, ...said}]),
    /** Throws if this can't be what they meant. `hash` is empty for one that was removed or refused. */
    judge: (id: string, now: {isOn: boolean; hash: string}) => {
      const said = all.get(id) ?? []
      const switches = said.filter(({isOn}) => isOn !== undefined)
      const last = switches.at(-1)
      const isFromOne = (some: readonly Said[]) => new Set(some.map(({device}) => device)).size <= 1
      if (last?.isOn === false && now.isOn) throw new Error(`${id} is on, though the last word was no`)
      // Another device's no can be one that this yes didn't know of.
      if (last?.isOn && !now.isOn && now.hash && switches.every(({isOn, device}) => isOn || device === last.device)) throw new Error(`${id} is off, though the last word was yes and nobody else said no`)
      const hashes = said.filter(({hash}) => hash !== undefined)
      if (!hashes.some(({hash}) => hash === now.hash)) throw new Error(`${id} has code that nobody said yes to`)
      if (isFromOne(hashes) && hashes.at(-1)!.hash !== now.hash) throw new Error(`${id} isn’t what was said last`)
    },
    ids: () => [...all.keys()],
  }
}
