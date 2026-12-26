// Creating a formatter is slow enough to notice when every row does it, so share them.
const time = new Intl.DateTimeFormat([], {hour: 'numeric', minute: '2-digit'})
const day = new Intl.DateTimeFormat([], {month: 'short', day: 'numeric'})
const dayWithYear = new Intl.DateTimeFormat([], {year: 'numeric', month: 'short', day: 'numeric'})
const longDay = new Intl.DateTimeFormat([], {weekday: 'short', month: 'short', day: 'numeric'})

export const formatTime = (at: number) => time.format(at)
export const formatDay = (at: number) => longDay.format(at)
export const formatWhen = (at: number) => {
  if (at <= 0) return ''
  const [then, now] = [new Date(at), new Date()]
  if (then.toDateString() === now.toDateString()) return time.format(at)
  return (then.getFullYear() === now.getFullYear() ? day : dayWithYear).format(at)
}
