// What this device remembers about transcribing.

export interface DeviceState {
  /** Transcribe without a tap. */
  automatic: boolean
  /** The app ended while the model was in memory, probably because that ran out. */
  crashed: boolean
}

const KEY = 'achat.transcription'
const LOADED_KEY = 'achat.transcription-loaded'
const OFF: DeviceState = {automatic: false, crashed: false}

const read = (): DeviceState => {
  try {
    const {automatic, crashed} = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>
    return {automatic: automatic === true, crashed: crashed === true}
  } catch {
    return OFF
  }
}

const listeners = new Set<() => void>()
let state: DeviceState | undefined
let since = Infinity
const adopt = (next: DeviceState) => {
  since = !next.automatic ? Infinity : state?.automatic ? since : Date.now()
  return (state = next)
}
const save = (next: DeviceState) => {
  adopt(next)
  localStorage.setItem(KEY, JSON.stringify(next))
  listeners.forEach(listener => listener())
  return next
}

/** Looks for a crash when first asked, not before: until this tab has the app to itself, the model
 *  may be in use in another one. */
export const current = (): DeviceState => {
  if (state) return state
  if (!localStorage.getItem(LOADED_KEY)) return adopt(read())
  localStorage.removeItem(LOADED_KEY)
  // Otherwise the same message would end the app again as soon as it's back.
  return save({automatic: false, crashed: true})
}
/** Since when it has been on without a break, counting only while the app is open. */
export const automaticSince = (): number => (current(), since)
export const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const setAutomatic = (automatic: boolean): void => void save({automatic, crashed: false})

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
  mark()
  save(OFF)
}
