import {useEffect, useState} from 'react'
import {useChatData} from '@/app/context'
import type {Reminder} from '@/chat/api'

const MINUTE = 60_000

/** The time, looked at again when `next` comes and at least every minute, because words like "Tomorrow"
 *  get old and a computer's timers stop while it sleeps. A phone's stop too, so also when achat is back on screen. */
export const useNow = (next?: (now: number) => number | undefined): number => {
  const [now, setNow] = useState(Date.now)
  const at = next?.(now) ?? Infinity
  useEffect(() => {
    const look = () => setNow(Date.now())
    const timer = setTimeout(look, Math.min(MINUTE, Math.max(0, at - Date.now())))
    document.addEventListener('visibilitychange', look)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', look)
    }
  }, [at, now])
  return now
}

const NONE: readonly Reminder[] = []

/** `all` is null while they can't be read. */
export const useReminders = (): {all: readonly Reminder[] | null; due: readonly Reminder[]; now: number} => {
  const all = useChatData(chat => chat.reminders.list(), [])
  const known = all ?? NONE
  const now = useNow(time => known.find(({at}) => at > time)?.at) // soonest first
  return {all, due: known.filter(({at}) => at <= now), now}
}
