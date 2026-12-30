import type {UploadOnItsWay} from '@/chat/api'

/** Smaller ones are there before anyone could read it. */
const WORTH_WORDS = 1_000_000
/** What's left of the bar for the case that it takes longer than it usually does, once the time is known, and once all is out. */
const [SPARE_TIME, SPARE_BYTES] = [.15, .1]
/** So much longer than usual still says nothing. */
const [LATE_BY, LATE_BY_MS] = [1.3, 5_000]

/** Goes on for ever, always slower, and never gets to 1. */
const nearing = (spare: number, time: number) => 1 - spare / (1 + Math.max(0, time) / spare)

const timeWords = (ms: number) => {
  const seconds = ms / 1000
  if (seconds > 90) return `about ${Math.ceil(seconds / 60)} min more`
  return seconds > 10 ? `about ${Math.ceil(seconds / 5) * 5} s more` : 'a few seconds more'
}

/**
 * How full the bar is, and what's said below it. The bytes go out in a moment, because something on the way to the server takes
 * them, and then the server needs its time for them, of which it says nothing. So the time that files usually take counts, too,
 * whichever is behind. `isOut`: the others have the message already, and only the file is still to come. `share` is null when all is out and nobody knows how long the rest takes, and 1 only when the server has it.
 */
export const barOf = ({size, sent, beganAt, allOutAt, isIn, usualSpeed, goesOn}: UploadOnItsWay, now: number, isOut = false): {share: number | null; words: string | null} => {
  const say = (share: number | null, words: string, more = '') => ({share, words: isOut ? `Still on its way${more}.${goesOn ? '' : ' Keep achat on the screen.'}` : size >= WORTH_WORDS ? words + more : null})
  if (isIn) return say(1, 'The server has it')
  const passed = Math.max(0, now - beganAt)
  const usualMs = usualSpeed === null ? null : size / usualSpeed * 1000
  const byTime = usualMs === null ? 1 : passed / usualMs <= 1 - SPARE_TIME ? passed / usualMs : nearing(SPARE_TIME, passed / usualMs - 1 + SPARE_TIME)
  if (allOutAt === null) return say(Math.min(byTime, sent / size * (1 - SPARE_BYTES)), 'Sending to the server')
  const takingIn = 'The server is taking it in'
  if (usualMs === null) return say(null, takingIn)
  // On a slow connection the bytes alone can take longer than files usually do, and then the server isn't late.
  const expectedMs = Math.max(usualMs, allOutAt - beganAt)
  const share = Math.min(byTime, nearing(SPARE_BYTES, (now - allOutAt) / expectedMs))
  // It can also be the connection: what's out may still be in this device's buffers.
  if (passed > expectedMs * LATE_BY + LATE_BY_MS) return say(share, 'This is taking longer than usual', isOut ? ', longer than usual' : '')
  return say(share, takingIn, passed < usualMs ? `, ${timeWords(usualMs - passed)}` : '')
}
