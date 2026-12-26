import type {RoomExtension} from '@/chat/api'

/** The service worker answers from here (public/sw.js). */
const CACHE = 'achat-extensions-v1'
const PREFIX = 'achat.extension '

/** What this person decided about an extension of a room, on this device. */
export interface Decision {
  /** The message with the code it was about. With another one, it has to be decided again. */
  eventId: string
  /** Where their own copy of the code is. It ends with the code's hash. Null when it's off. */
  address: string | null
  /** It's off because achat got stuck while it ran. */
  stuck: boolean
}

const hashOf = async (source: string) =>
  [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(source)))].map(byte => byte.toString(16).padStart(2, '0')).join('')

const read = (key: string): Decision | null => {
  try {
    const {eventId, address, stuck} = JSON.parse(localStorage.getItem(key) ?? 'null') ?? {}
    return typeof eventId === 'string' ? {eventId, address: typeof address === 'string' ? address : null, stuck: stuck === true} : null
  } catch {
    return null
  }
}
const save = (key: string, decision: Decision) => localStorage.setItem(key, JSON.stringify(decision))
const drop = async (address: string | null | undefined) => {
  if (address) await (await caches.open(CACHE)).delete(address)
}

/** For signing out. */
export const forgetExtensions = async (): Promise<void> => {
  Object.keys(localStorage).filter(key => key.startsWith(PREFIX)).forEach(key => localStorage.removeItem(key))
  await caches.delete(CACHE)
}

export const createApprovals = (userId: string) => {
  const keyOf = (roomId: string, id: string) => `${PREFIX}${userId} ${roomId} ${id}`
  return {
    keyOf,
    read: (roomId: string, id: string) => read(keyOf(roomId, id)),
    /** Keeps a copy of exactly this code. That it may run is written last, so it can't before the copy is there. */
    approve: async (roomId: string, {id, eventId}: RoomExtension, source: string): Promise<void> => {
      const key = keyOf(roomId, id)
      const before = read(key)
      // Each approval has its own copy. The random part says nothing about the room, should a request ever get out.
      const address = `/extension/${crypto.randomUUID()}/${await hashOf(source)}.js`
      await (await caches.open(CACHE)).put(address, new Response(source))
      try {
        save(key, {eventId, address, stuck: false})
      } catch (error) {
        await drop(address)
        throw error
      }
      await drop(before?.address)
    },
    /** Also for one that was never on, so that it isn't asked about again. */
    decline: async (roomId: string, {id, eventId}: RoomExtension): Promise<void> => {
      const key = keyOf(roomId, id)
      const before = read(key)
      save(key, {eventId, address: null, stuck: false})
      await drop(before?.address)
    },
    /** What was approved, which is what runs, whatever the server says by now. */
    copy: async (address: string): Promise<string | null> => (await (await caches.open(CACHE)).match(address))?.text() ?? null,
    /** Takes one that achat got stuck with out of use. */
    stop: (key: string) => {
      const before = key.startsWith(PREFIX) ? read(key) : null
      if (!before) return
      save(key, {...before, address: null, stuck: true})
      void drop(before.address).catch(error => console.warn('The code of an extension couldn’t be deleted', error))
    },
  }
}
export type Approvals = ReturnType<typeof createApprovals>
