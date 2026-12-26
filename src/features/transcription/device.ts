// What this device remembers about transcribing.

export interface DeviceState {
  /** Transcribe without a tap. */
  automatic: boolean
  /** Someone chose whether it's automatic, or a crash did, so it isn't offered any more. */
  asked: boolean
  /** The app ended while the model was in memory, probably because that ran out. */
  crashed: boolean
}

const KEY = 'achat.transcription'
const LOADED_KEY = 'achat.transcription-loaded'
const OFF: DeviceState = {automatic: false, asked: false, crashed: false}

const read = (): DeviceState => {
  try {
    const {automatic, asked, crashed} = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>
    return {automatic: automatic === true, asked: asked === true, crashed: crashed === true}
  } catch {
    return OFF
  }
}

const listeners = new Set<() => void>()
let state: DeviceState | undefined
let since = Infinity
const adopt = (next: DeviceState, from = Date.now()) => {
  since = !next.automatic ? Infinity : state?.automatic ? since : from
  return (state = next)
}
const notify = () => listeners.forEach(listener => listener())
const save = (next: DeviceState, from?: number) => {
  adopt(next, from)
  localStorage.setItem(KEY, JSON.stringify(next))
  notify()
  return next
}

/** Looks for a crash when first asked, not before: until this tab has the app to itself, the model
 *  may be in use in another one. */
export const current = (): DeviceState => {
  if (state) return state
  if (!localStorage.getItem(LOADED_KEY)) return adopt(read())
  localStorage.removeItem(LOADED_KEY)
  // Otherwise the same message would end the app again as soon as it's back.
  return save({automatic: false, asked: true, crashed: true})
}
/** Since when it has been on without a break, counting only while the app is open. */
export const automaticSince = (): number => (current(), since)
export const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
/** Turning it on covers what was sent `from` then on. */
export const setAutomatic = (automatic: boolean, from?: number): void => void save({automatic, asked: true, crashed: false}, from)

const opened = Date.now()
let newest: {eventId: string; sentAt: number} | null = null
/** Tells of a voice message of your own, which may be the one to offer automatic under. */
export const sawYours = ({eventId, sentAt}: {eventId: string; sentAt: number}): void => {
  if (sentAt < (newest ? newest.sentAt + 1 : opened)) return
  newest = {eventId, sentAt}
  notify()
}
/** The message under which to offer automatic. Null once someone has answered. */
export const offeredUnder = (): string | null => (!current().asked && newest?.eventId) || null

let loaded = false
const mark = () => {
  // A phone may end an app in the background at any time. That's no crash.
  if (loaded && document.visibilityState !== 'hidden') localStorage.setItem(LOADED_KEY, '1')
  else localStorage.removeItem(LOADED_KEY)
}
document.addEventListener('visibilitychange', () => loaded && mark())
export const setLoaded = (now: boolean): void => {
  current()
  loaded = now
  mark()
}

export const forget = (): void => {
  loaded = false
  newest = null
  mark()
  save(OFF)
}
