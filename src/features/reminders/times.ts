import {isSameYear, nearDay, onDay} from '@/app/dates'

export interface TimeChoice {
  label: string
  at: number
}

const HOUR = 60 * 60 * 1000
const MORNING = 9
const EVENING = 18
/** Before this, someone still awake means the morning that's coming, not the one after. */
const NIGHT_ENDS = 5
const MONDAY = 1

/** What to offer when someone wants a message back. */
export const timeChoices = (date: Date): TimeChoice[] => {
  const now = date.getTime()
  const night = date.getHours() < NIGHT_ENDS
  const toMonday = (MONDAY - date.getDay() + 7) % 7 || 7
  return [
    {label: 'In an hour', at: now + HOUR},
    {label: 'In 3 hours', at: now + 3 * HOUR},
    ...(night ? [{label: 'This morning', at: onDay(now, 0, MORNING)}] : []),
    // Any closer, and the ones above do.
    ...(date.getHours() < EVENING - 3 ? [{label: 'This evening', at: onDay(now, 0, EVENING)}] : []),
    {label: 'Tomorrow morning', at: onDay(now, 1, MORNING)},
    ...(toMonday > 1 ? [{label: 'Next Monday', at: onDay(now, toMonday, MORNING)}] : []),
  ]
}

/** What a date and time field holds for a moment, in this device's time zone. */
export const toField = (at: number): string => {
  const date = new Date(at)
  const two = (value: number) => String(value).padStart(2, '0')
  return `${String(date.getFullYear()).padStart(4, '0')}-${two(date.getMonth() + 1)}-${two(date.getDate())}T${two(date.getHours())}:${two(date.getMinutes())}`
}

export const formatDue = (at: number, now: number): string => {
  const due = new Date(at)
  const date = nearDay(at, now)
    ?? due.toLocaleDateString([], isSameYear(at, now) ? {weekday: 'short', month: 'short', day: 'numeric'} : {year: 'numeric', month: 'short', day: 'numeric'})
  // Not a formatter that is made once: it would stay in the time zone where achat was opened.
  return `${date}, ${due.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'})}`
}
