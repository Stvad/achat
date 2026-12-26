import {useEffect, useState} from 'react'
import {useChat, useChatData} from '@/app/context'
import type {Quote, Reminder} from '@/chat/api'

/** Timers can't wait longer than about 24 days. */
const LONGEST_MS = 24 * 60 * 60 * 1000

/** The time, looked at again when `next` comes. A phone stops timers while achat isn't on screen, so also when it's back. */
const useNow = (next: (now: number) => number | undefined): number => {
  const [now, setNow] = useState(Date.now)
  const at = next(now)
  useEffect(() => {
    const look = () => setNow(Date.now())
    const timer = at === undefined ? undefined : setTimeout(look, Math.min(LONGEST_MS, Math.max(0, at - Date.now())))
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
export const useReminders = (): {all: readonly Reminder[] | null; due: readonly Reminder[]; upcoming: readonly Reminder[]; now: number} => {
  const all = useChatData(chat => chat.reminders.list(), [])
  const known = all ?? NONE
  const now = useNow(time => known.find(({at}) => at > time)?.at) // soonest first
  return {all, due: known.filter(({at}) => at <= now), upcoming: known.filter(({at}) => at > now), now}
}

/** What a reminder is about. Null until that's known, and when it can't be found out, for example offline. */
export const useReminded = (reminder: Reminder): Quote | null => {
  const chat = useChat()
  const [message, setMessage] = useState<Quote | null>(null)
  const {id} = reminder
  useEffect(() => {
    let stale = false
    chat.reminders.message(reminder).then(found => !stale && setMessage(found), () => {})
    return () => { stale = true }
    // A reminder keeps its message.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [chat, id])
  return message
}
