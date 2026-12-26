import {useSyncExternalStore} from 'react'
import {formatDay, formatWhen, nextMidnight, renewFormatters} from './dates'

const MINUTE = 60_000

const dayEnds = () => nextMidnight(Date.now())
let timer: ReturnType<typeof setTimeout> | undefined
const listeners = new Set<() => void>()

const wait = () => {
  clearTimeout(timer)
  timer = setTimeout(look, Math.min(MINUTE, dayEnds() - Date.now())) // a longer one is late by as long as a computer slept
}
const look = () => {
  wait()
  renewFormatters()
  listeners.forEach(listener => listener())
}
const subscribe = (listener: () => void) => {
  listeners.add(listener)
  if (listeners.size === 1) {
    wait()
    document.addEventListener('visibilitychange', look)
  }
  return () => {
    listeners.delete(listener)
    if (listeners.size) return
    clearTimeout(timer)
    document.removeEventListener('visibilitychange', look)
  }
}
/** The last moment of today, so it changes when the day does. */
export const useToday = () => useSyncExternalStore(subscribe, dayEnds) - 1

/** When something was, as shortly as it can be said. */
export const When = ({at, className}: {at: number; className?: string}) => <time className={className}>{formatWhen(at, useToday())}</time>

/** The day of the messages under it. */
export const Day = ({at}: {at: number}) => <>{formatDay(at, useToday())}</>
