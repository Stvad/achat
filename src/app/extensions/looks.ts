import {within} from '@/chat/until'

/** For finding out about a new version. After that it asks. */
const LONGEST_MS = 30_000

/** Looks once at each new version that needn't ask, and says which are being looked at. */
export const createLooks = (onDone: () => void) => {
  /** By extension. `about` is the version, and the one that it was compared with. */
  const looks = new Map<string, {eventId: string; about: string; state: 'going' | 'done' | 'failed'; ended: Promise<void>}>()
  return {
    /** `work` gets a function that says whether it's too late to change anything. */
    start: (id: string, eventId: string, base: string, work: (isLate: () => boolean) => Promise<void>) => {
      const about = `${eventId} ${base}`
      if (looks.get(id)?.about === about) return
      const look = {eventId, about, state: 'going' as 'going' | 'done' | 'failed', ended: Promise.resolve()}
      looks.set(id, look)
      look.ended = within(LONGEST_MS, work(() => look.state !== 'going' || looks.get(id) !== look), 'That took too long.').then(() => { look.state = 'done' }, error => {
        look.state = 'failed'
        console.warn('A new version of an extension couldn’t be looked at, so it asks', error)
      }).then(onDone)
    },
    isGoing: (id: string, eventId: string) => looks.get(id)?.eventId === eventId && looks.get(id)?.state === 'going',
    /** After what may have been only the connection. */
    again: () => looks.forEach(({state}, id) => { if (state === 'failed') looks.delete(id) }),
    settled: async () => { while ([...looks.values()].some(({state}) => state === 'going')) await Promise.all([...looks.values()].map(({ended}) => ended)) },
  }
}
