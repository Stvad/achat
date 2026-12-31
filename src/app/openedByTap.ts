import {within} from '@/chat/until'

/** As in public/sw/tap.js, which writes it. */
interface Tap { at: number; tried: {did: string}[] }

/** From the tap until the page begins to load. */
const OPENS_WITHIN_MS = 12_000

/** Whether the service worker opened this page because somebody tapped a notification. Its own note says so, and not the address, because
 *  any link could have that. */
export const isOpenedByTap = async (lookAtKept: () => Promise<{match(path: string): Promise<Response | undefined>}>): Promise<boolean> => {
  try {
    const read = async () => (await (await lookAtKept()).match('/taps'))?.json() as Promise<Tap[] | undefined>
    const taps = await within(1000, read(), 'The browser doesn’t say what it kept.')
    return (taps ?? []).some(({at, tried}) => {
      const later = performance.timeOrigin - at
      return tried.some(({did}) => did === 'open') && later >= 0 && later < OPENS_WITHIN_MS
    })
  } catch {
    return false
  }
}
