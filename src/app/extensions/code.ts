import {everyCharacterOf, hashOf} from '@/chat/hash'
import {forgetNote, takeBadEnding} from './watch'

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
export const readCode = async (address: string): Promise<string | null> => {
  const kept = await (await caches.open(CACHE)).match(address)
  return kept ? everyCharacterOf(await kept.arrayBuffer()) : null
}
/** Without reading it: all of them together can be more than a phone has room for. */
export const hasCode = async (address: string): Promise<boolean> => await (await caches.open(CACHE)).match(address) !== undefined
/** The decision is what counts, so a copy that can't be deleted holds nothing up. */
export const dropCode = (address: string | null | undefined) => {
  if (address) void caches.open(CACHE).then(cache => cache.delete(address)).catch(error => console.warn('The code of an extension couldn’t be deleted', error))
}

/** Whether some extension may start here with achat, and it wasn't started without. */
export const mayAnyStart = (): boolean => {
  if (new URLSearchParams(location.search).has('safe')) return false
  try {
    return Object.keys(localStorage).filter(key => key.startsWith(`${PREFIX}own `)).some(key => {
      const {code, longCode} = JSON.parse(localStorage.getItem(key)!) as {code: object; longCode?: object}
      return Object.keys({...code, ...longCode}).length > 0
    })
  } catch {
    return false
  }
}

/** For signing out. The decisions go at once: later they could be another login's, if this tab is frozen in between. */
export const forgetExtensions = async (): Promise<void> => {
  Object.keys(localStorage).filter(key => key.startsWith(PREFIX)).forEach(key => localStorage.removeItem(key))
  forgetNote()
  takeBadEnding()
  // Extensions could have written into achat's own files too, and the next person would get that as achat.
  await Promise.all([CACHE, SHELL].map(name => caches.delete(name)))
}
