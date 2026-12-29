// How fast larger files usually get to the server from this device, to say how long the next one takes. Signing out deletes it.
import {readUploadNotes} from './uploadNotes'

const KEY = 'achat.upload-speeds'
const MOST = 5
/** What smaller ones take is mostly the way there and back. */
const TELLING = 1_000_000

/** In bytes per second, the newest last. Null if none were ever kept. */
const read = (): number[] | null => {
  try {
    const kept = JSON.parse(localStorage.getItem(KEY) ?? 'null') as unknown
    return Array.isArray(kept) ? kept.filter((speed): speed is number => typeof speed === 'number' && speed > 0) : null
  } catch {
    return null
  }
}
const speedOf = (size: number, ms: number) => (size >= TELLING && ms > 0 ? [size / ms * 1000] : [])
/** For a device that sent files before achat kept speeds. */
const fromNotes = () => readUploadNotes().flatMap(({size, end, last}) => {
  const {sendMs, answerMs} = last.at(-1) ?? {}
  return end === 'sent' && typeof sendMs === 'number' && typeof answerMs === 'number' ? speedOf(size, sendMs + answerMs) : []
})

const known = () => read() ?? fromNotes()

/** Call it once the server has said that it has a file. `ms` is all the time it took. */
export const noteUploadSpeed = (size: number, ms: number) => {
  const speed = speedOf(size, ms)
  if (!speed.length) return
  try {
    localStorage.setItem(KEY, JSON.stringify([...known(), ...speed].slice(-MOST)))
  } catch {
    // No room left. What the person writes matters more.
  }
}

/** The one in the middle, or the faster of two, so that a single file on a bad connection changes nothing once there was another. Null if there was none yet. */
export const usualUploadSpeed = (): number | null => {
  const speeds = known().toSorted((a, b) => a - b)
  return speeds[Math.floor(speeds.length / 2)] ?? null
}

export const forgetUploadSpeed = async (): Promise<void> => localStorage.removeItem(KEY)
