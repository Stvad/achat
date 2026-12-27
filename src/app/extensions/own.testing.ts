import {vi} from 'vitest'
import type {ChatApi, ExtensionCode, OwnExtensionList} from '@/chat/api'
import {hashOf} from '@/chat/hash'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {textLinksFacet} from '../extensionPoints'
import {createExtensions} from './running'

/** An account with its data, and devices that each have a storage of their own. One is in use at a time. */
export const createAccount = () => {
  /** Every list the account has had. The newest is the last. */
  const lists: (OwnExtensionList | null)[] = [null]
  const code = new Map<string, string>()
  /** The code in the messages of a room, by the server's id. */
  const inRoom = new Map<string, string>()
  const server = {
    lists, code, inRoom,
    online: true,
    /** What happens between a device asking to change the list and that being done. Once. */
    meanwhile: async () => {},
    /** Which list it shows. Normally the last one. */
    shows: null as OwnExtensionList | null | undefined,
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
  const chat = {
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
      },
      load: async hash => {
        await Promise.resolve()
        need()
        const source = code.get(hash)
        if (source === undefined || await hashOf(source) !== hash) throw new Error('hasn’t arrived')
        return source
      },
      save: async source => {
        need()
        code.set(await hashOf(source), source)
      },
      forget: async hash => void code.delete(hash), dropUnreadable: async () => {},
    },
    roomExtensions: {
      load: async (_, {eventId}) => {
        await Promise.resolve()
        need()
        const source = inRoom.get(eventId)
        if (source === undefined) throw new Error('not there')
        return {source} as ExtensionCode
      },
    } as ChatApi['roomExtensions'],
  } satisfies Pick<ChatApi, 'ownExtensions' | 'roomExtensions' | 'subscribe'>

  let close = () => {}
  let settled = async () => {}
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
          return {default: ({textLinksFacet: points}) => points.of({id: source, find: () => []})}
        }})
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
