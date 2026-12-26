import {useSyncExternalStore} from 'react'
import {formatDay, formatWhen, nextMidnight} from './dates'

let now = Date.now()
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

const look = () => {
  clearTimeout(timer)
  const before = nextMidnight(now)
  now = Date.now()
  if (listeners.size) timer = setTimeout(look, nextMidnight(now) - now)
  if (nextMidnight(now) !== before) listeners.forEach(listener => listener())
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  if (listeners.size === 1) {
    look()
    document.addEventListener('visibilitychange', look) // a timer stands still while a phone sleeps
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size) return
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', look)
  }
}
/** Changes when the day does. */
const useToday = () => useSyncExternalStore(subscribe, () => nextMidnight(now)) - 1

/** When something was, as shortly as it can be said. */
export const When = ({at, className}: {at: number; className?: string}) => <time className={className}>{formatWhen(at, useToday())}</time>

/** The day of the messages under it. */
export const Day = ({at}: {at: number}) => <>{formatDay(at, useToday())}</>
