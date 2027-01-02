const formatters = () => ({
  time: new Intl.DateTimeFormat([], {hour: 'numeric', minute: '2-digit'}),
  weekday: new Intl.DateTimeFormat([], {weekday: 'short'}),
  day: new Intl.DateTimeFormat([], {month: 'short', day: 'numeric'}),
  dayWithYear: new Intl.DateTimeFormat([], {year: 'numeric', month: 'short', day: 'numeric'}),
  longDay: new Intl.DateTimeFormat([], {weekday: 'short', month: 'short', day: 'numeric'}),
  longDayWithYear: new Intl.DateTimeFormat([], {weekday: 'short', year: 'numeric', month: 'short', day: 'numeric'}),
})
// Creating one is slow enough to notice when every row does it, so share them.
let format = formatters()
/** They keep the time zone they were made in, and people travel. */
export const renewFormatters = () => { format = formatters() }

/** So many days after the day of `at`. By the calendar, because some days have 23 or 25 hours. */
export const onDay = (at: number, days: number, hour = 0) => {
  const date = new Date(at)
  return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days, hour).getTime()
}
export const isSameYear = (at: number, now: number) => new Date(at).getFullYear() === new Date(now).getFullYear()

export const nextMidnight = (now: number) => onDay(now, 1)

const NEAR = [['Yesterday', -1], ['Today', 0], ['Tomorrow', 1]] as const
/** The day in one word, if it's right beside today. */
export const nearDay = (at: number, now: number) => NEAR.find(([, days]) => onDay(at, 0) === onDay(now, days))?.[0] ?? null

export const dayOf = (at: number) => new Date(at).toDateString()

export const formatTime = (at: number) => format.time.format(at)

/** Heads a day in a conversation. In the interface, use `Day`, which is still right tomorrow. */
export const formatDay = (at: number, now: number) => nearDay(at, now) ?? (isSameYear(at, now) ? format.longDay : format.longDayWithYear).format(at)

/** For the middle of a sentence. It stays right tomorrow. */
export const formatDate = (at: number, now: number) => (isSameYear(at, now) ? format.day : format.dayWithYear).format(at)

/** The name of a weekday is clear only for as long as there was no other since. */
const NAMED_DAYS = 6
/** As short as it can be, for a list. In the interface, use `When`, which is still right tomorrow. */
export const formatWhen = (at: number, now: number) => {
  if (at <= 0) return ''
  const near = nearDay(at, now)
  if (near) return near === 'Today' ? format.time.format(at) : near
  if (at < now && at >= onDay(now, -NAMED_DAYS)) return format.weekday.format(at)
  return formatDate(at, now)
}
