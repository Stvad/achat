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

/** By the calendar, so that nine o'clock stays nine o'clock when the clocks change. */
const onDay = (now: Date, days: number, hour: number) =>
  new Date(now.getFullYear(), now.getMonth(), now.getDate() + days, hour).getTime()

/** What to offer when someone wants a message back. */
export const timeChoices = (now: Date): TimeChoice[] => {
  const night = now.getHours() < NIGHT_ENDS
  const toMonday = (MONDAY - now.getDay() + 7) % 7 || 7
  return [
    {label: 'In an hour', at: now.getTime() + HOUR},
    {label: 'In 3 hours', at: now.getTime() + 3 * HOUR},
    ...(night ? [{label: 'This morning', at: onDay(now, 0, MORNING)}] : []),
    // Any closer, and the ones above do.
    ...(now.getHours() < EVENING - 3 ? [{label: 'This evening', at: onDay(now, 0, EVENING)}] : []),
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
  const isOn = (days: number) => due.toDateString() === new Date(onDay(new Date(now), days, 12)).toDateString()
  const isThisYear = due.getFullYear() === new Date(now).getFullYear()
  const date = isOn(0) ? 'Today' : isOn(1) ? 'Tomorrow' : isOn(-1) ? 'Yesterday'
    : due.toLocaleDateString([], isThisYear ? {weekday: 'short', month: 'short', day: 'numeric'} : {year: 'numeric', month: 'short', day: 'numeric'})
  // Not a formatter that is made once: it would stay in the time zone where achat was opened.
  return `${date}, ${due.toLocaleTimeString([], {hour: 'numeric', minute: '2-digit'})}`
}
