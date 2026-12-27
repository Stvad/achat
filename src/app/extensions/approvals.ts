import type {RoomExtension} from '@/chat/api'
import {hashOf} from '@/chat/hash'
import {forgetNote} from './watch'

/** The service worker answers from here (public/sw.js). */
const CACHE = 'achat-extensions-v1'
/** achat's own files, also kept by the service worker. */
const SHELL = 'achat-shell-v1'
/** Everything that begins with this is about extensions on this device, and goes when the person signs out. */
export const PREFIX = 'achat.extension '

/** What this person decided about an extension of a room, on this device. */
export interface Decision {
  /** The message with the code it was about. With another one, it has to be decided again. */
  eventId: string
  /** Of the code they turned on last. Stays when it's off, to say so if the server then has other code. */
  hash: string | null
  /** Where their own copy of the code is. It ends with the code's hash. Null when it's off. */
  address: string | null
  /** It's off because achat got stuck while it ran. */
  stuck: boolean
}

const textOrNull = (value: unknown) => (typeof value === 'string' ? value : null)
const read = (key: string): Decision | null => {
  try {
    const {eventId, hash, address, stuck} = (JSON.parse(localStorage.getItem(key) ?? 'null') ?? {}) as Partial<Record<keyof Decision, unknown>>
    return typeof eventId === 'string' ? {eventId, hash: textOrNull(hash), address: textOrNull(address), stuck: stuck === true} : null
  } catch {
    return null
  }
}
/** Keeps a copy of exactly this code. The random part of its address says nothing about whose it is, should a request ever get out. */
export const keepCode = async (source: string): Promise<{hash: string; address: string}> => {
  const hash = await hashOf(source)
  const address = `/extension/${crypto.randomUUID()}/${hash}.js`
  await (await caches.open(CACHE)).put(address, new Response(source))
  return {hash, address}
}
export const readCode = async (address: string): Promise<string | null> => (await (await caches.open(CACHE)).match(address))?.text() ?? null
const save = (key: string, decision: Decision) => localStorage.setItem(key, JSON.stringify(decision))
/** The decision is what counts, so a copy that can't be deleted holds nothing up. */
export const dropCode = (address: string | null | undefined) => {
  if (address) void caches.open(CACHE).then(cache => cache.delete(address)).catch(error => console.warn('The code of an extension couldn’t be deleted', error))
}

/** For signing out. The decisions go at once: later they could be another login's, if this tab is frozen in between. */
export const forgetExtensions = async (): Promise<void> => {
  Object.keys(localStorage).filter(key => key.startsWith(PREFIX)).forEach(key => localStorage.removeItem(key))
  forgetNote()
  // Extensions could have written into achat's own files too, and the next person would get that as achat.
  await Promise.all([CACHE, SHELL].map(name => caches.delete(name)))
}

/** `isOver` once someone may be signing out: nothing may be saved then, or it would stay behind. */
export const createApprovals = (userId: string, isOver: () => boolean) => {
  const keyOf = (roomId: string, id: string) => `${PREFIX}${userId} ${roomId} ${id}`
  return {
    keyOf,
    read: (roomId: string, id: string) => read(keyOf(roomId, id)),
    /** Keeps a copy of exactly this code. That it may run is written last, so it can't before the copy is there. */
    approve: async (roomId: string, {id, eventId}: RoomExtension, source: string): Promise<void> => {
      const key = keyOf(roomId, id)
      const before = read(key)
      const {hash, address} = await keepCode(source) // each approval has its own
      try {
        if (isOver()) throw new Error('achat was closed meanwhile')
        save(key, {eventId, hash, address, stuck: false})
      } catch (error) {
        dropCode(address)
        throw error
      }
      dropCode(before?.address)
    },
    /** Also for one that was never on, so that it isn't asked about again. */
    decline: (roomId: string, {id, eventId}: RoomExtension): void => {
      const key = keyOf(roomId, id)
      const before = read(key)
      save(key, {eventId, hash: before?.eventId === eventId ? before.hash : null, address: null, stuck: false})
      dropCode(before?.address)
    },
    /** Whether this isn't the code that they turned on last for the same message. Only a server that swaps it does that. */
    isSwapped: async (roomId: string, {id, eventId}: RoomExtension, source: string): Promise<boolean> => {
      const decision = read(keyOf(roomId, id))
      return decision?.eventId === eventId && decision.hash !== null && decision.hash !== await hashOf(source)
    },
    /** What was approved, which is what runs, whatever the server says by now. */
    copy: readCode,
    /** Takes one that achat got stuck with out of use. */
    stop: (key: string) => {
      const before = read(key)
      if (!before) return
      save(key, {...before, address: null, stuck: true})
      dropCode(before.address)
    },
  }
}
