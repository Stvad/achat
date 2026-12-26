// What this device remembers about transcribing.

export interface DeviceState {
  /** Transcribe without a tap. */
  automatic: boolean
  /** The app ended while the model was busy, probably because the memory ran out. */
  crashed: boolean
}

const KEY = 'achat.transcription'
const BUSY_KEY = 'achat.transcription-busy'

const read = (): DeviceState => {
  try {
    const {automatic, crashed} = JSON.parse(localStorage.getItem(KEY) ?? '{}') as Record<string, unknown>
    return {automatic: automatic === true, crashed: crashed === true}
  } catch {
    return {automatic: false, crashed: false}
  }
}

const listeners = new Set<() => void>()
let state = read()
const save = (next: DeviceState) => {
  state = next
  localStorage.setItem(KEY, JSON.stringify(next))
  listeners.forEach(listener => listener())
}

// Otherwise the same message would end the app again as soon as it's back.
if (localStorage.getItem(BUSY_KEY)) {
  localStorage.removeItem(BUSY_KEY)
  save({automatic: false, crashed: true})
}

export const current = (): DeviceState => state
export const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}
export const setAutomatic = (automatic: boolean): void => save({automatic, crashed: false})

let busy = false
const mark = () => {
  // A phone may end an app in the background at any time. That's no crash.
  if (busy && document.visibilityState !== 'hidden') localStorage.setItem(BUSY_KEY, '1')
  else localStorage.removeItem(BUSY_KEY)
}
document.addEventListener('visibilitychange', mark)
export const notes = {
  begin: (): void => {
    busy = true
    mark()
  },
  end: (): void => {
    busy = false
    mark()
  },
}
