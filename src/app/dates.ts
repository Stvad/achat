// Creating a formatter is slow enough to notice when every row does it, so share them.
const time = new Intl.DateTimeFormat([], {hour: 'numeric', minute: '2-digit'})
const weekday = new Intl.DateTimeFormat([], {weekday: 'short'})
const day = new Intl.DateTimeFormat([], {month: 'short', day: 'numeric'})
const dayWithYear = new Intl.DateTimeFormat([], {year: 'numeric', month: 'short', day: 'numeric'})
const longDay = new Intl.DateTimeFormat([], {weekday: 'short', month: 'short', day: 'numeric'})
const longDayWithYear = new Intl.DateTimeFormat([], {weekday: 'short', year: 'numeric', month: 'short', day: 'numeric'})

/** Midnight, so many days after the day of `at`. By the calendar, because some days have 23 or 25 hours. */
const midnight = (at: number, days = 0) => {
  const date = new Date(at)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days).getTime()
}
const isIn = (year: Date, at: number) => new Date(at).getFullYear() === year.getFullYear()

export const nextMidnight = (now: number) => midnight(now, 1)

const NEAR = [['Yesterday', -1], ['Today', 0], ['Tomorrow', 1]] as const
/** The day in one word, if it's right beside today. */
export const nearDay = (at: number, now: number) => NEAR.find(([, days]) => midnight(at) === midnight(now, days))?.[0] ?? null

export const formatTime = (at: number) => time.format(at)

/** Heads a day in a conversation. In the interface, use `Day`, which is still right tomorrow. */
export const formatDay = (at: number, now: number) => nearDay(at, now) ?? (isIn(new Date(now), at) ? longDay : longDayWithYear).format(at)

/** The name of a weekday is clear only for as long as there was no other since. */
const NAMED_DAYS = 6
/** As short as it can be, for a list. In the interface, use `When`, which is still right tomorrow. */
export const formatWhen = (at: number, now: number) => {
  if (at <= 0) return ''
  if (midnight(at) === midnight(now)) return time.format(at)
  if (midnight(at) === midnight(now, -1)) return 'Yesterday'
  if (at < now && at >= midnight(now, -NAMED_DAYS)) return weekday.format(at)
  return (isIn(new Date(now), at) ? day : dayWithYear).format(at)
}
