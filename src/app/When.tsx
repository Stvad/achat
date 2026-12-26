import {useSyncExternalStore} from 'react'
import {formatDay, formatWhen, nextMidnight} from './dates'

const dayEnds = () => nextMidnight(Date.now())
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

const wait = () => {
  clearTimeout(timer)
  timer = setTimeout(look, dayEnds() - Date.now())
}
const look = () => {
  wait()
  listeners.forEach(listener => listener())
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  if (listeners.size === 1) {
    wait()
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
const useToday = () => useSyncExternalStore(subscribe, dayEnds) - 1

/** When something was, as shortly as it can be said. */
export const When = ({at, className}: {at: number; className?: string}) => <time className={className}>{formatWhen(at, useToday())}</time>

/** The day of the messages under it. */
export const Day = ({at}: {at: number}) => <>{formatDay(at, useToday())}</>
