import {hashOf} from '@/chat/hash'
import {forgetNote} from './watch'

/** The service worker answers from here (public/sw.js). */
const CACHE = 'achat-extensions-v1'
/** achat's own files, also kept by the service worker. */
const SHELL = 'achat-shell-v1'
/** Everything that begins with this is about extensions on this device, and goes when the person signs out. */
export const PREFIX = 'achat.extension '

/** Keeps a copy of exactly this code. The random part of its address says nothing about whose it is, should a request ever get out. */
export const keepCode = async (source: string): Promise<{hash: string; address: string}> => {
  const hash = await hashOf(source)
  const address = `/extension/${crypto.randomUUID()}/${hash}.js`
  await (await caches.open(CACHE)).put(address, new Response(source))
  return {hash, address}
}
export const readCode = async (address: string): Promise<string | null> => (await (await caches.open(CACHE)).match(address))?.text() ?? null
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

/** What was decided about a room's extension before that counted for all devices. */
interface OldDecision {
  roomId: string
  id: string
  eventId: string
  hash: string
  address: string | null
  stuck: boolean
}
const oldKeys = (userId: string) => Object.keys(localStorage).filter(key => key.startsWith(`${PREFIX}${userId} `))
const textOr = <Otherwise,>(value: unknown, otherwise: Otherwise) => (typeof value === 'string' ? value : otherwise)
export const oldDecisions = (userId: string): OldDecision[] => oldKeys(userId).flatMap(key => {
  try {
    const [roomId, ...id] = key.slice(PREFIX.length + userId.length + 1).split(' ')
    const {eventId, hash, address, stuck} = JSON.parse(localStorage.getItem(key) ?? '{}') as Record<string, unknown>
    return typeof eventId === 'string' ? [{roomId, id: id.join(' '), eventId, hash: textOr(hash, ''), address: textOr(address, null), stuck: stuck === true}] : []
  } catch {
    return []
  }
})
export const forgetOldDecisions = (userId: string) => oldKeys(userId).forEach(key => localStorage.removeItem(key))
