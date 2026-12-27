import {useSyncExternalStore} from 'react'
import {useKeysOf} from '.'
import {isMac} from './keys'
import {chatShortcut} from './shell'

/** Holding the key this long isn't the beginning of a shortcut that someone knows. */
const HELD_MS = 500
let held = false
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()
const set = (next: boolean) => {
  clearTimeout(timer)
  if (held === next) return
  held = next
  listeners.forEach(listener => listener())
}
addEventListener('keydown', ({key, repeat}: KeyboardEvent) => {
  if (repeat) return
  set(false)
  if (key === 'Control' || (isMac() && key === 'Meta')) timer = setTimeout(() => set(true), HELD_MS)
}, true)
addEventListener('keyup', () => set(false), true)
addEventListener('blur', () => set(false)) // the key can come up in another window

const subscribe = (listener: () => void) => {
  listeners.add(listener)
  return () => void listeners.delete(listener)
}

const Keys = ({place}: {place: number}) => {
  const combination = useKeysOf()('app', chatShortcut(place))
  return combination ? <kbd className="place-keys" aria-hidden>{combination.key.toUpperCase()}</kbd> : null
}

/** On one of the first conversations in the list while ⌘ or Ctrl is held: what to press with it. */
export const PlaceKeys = ({place}: {place: number}) => useSyncExternalStore(subscribe, () => held) ? <Keys place={place} /> : null
