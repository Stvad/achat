/** Who has the microphone, for recorders that share it. */
export interface Microphone {
  /** Makes whoever asked for it last stop with it. */
  free(): Promise<void> | null
  /** Told each time a recording starts, and when it stops, whatever happens to it then. */
  onUse?(): void
}

const listeners = new Set<() => void>()
/** For work that is best done before a recording is sent. Called when one starts and when it stops. */
export const onRecording = (listener: () => void): (() => void) => {
  listeners.add(listener)
  return () => listeners.delete(listener)
}

/** The one of this device. A thread can be open next to its room, and each has its own recorder. */
export const microphone: Microphone = {
  free: () => null,
  // Later, so that nothing which goes wrong there can end the recording.
  onUse: () => listeners.forEach(listener => queueMicrotask(listener)),
}
