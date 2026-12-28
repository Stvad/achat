import {useSyncExternalStore} from 'react'

/** The ids of the devices that may count as verified although no comparison with them was done. Here, so that it outlives the page. */
let unfinished: readonly string[] = []
const listeners = new Set<() => void>()
/** Once the person has confirmed the emoji, until a comparison is done. */
export const noteUnfinished = (deviceId: string, is: boolean) => {
  if (unfinished.includes(deviceId) === is) return
  unfinished = is ? [...unfinished, deviceId] : unfinished.filter(id => id !== deviceId)
  listeners.forEach(tell => tell())
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}
export const useUnfinished = () => useSyncExternalStore(subscribe, () => unfinished)
