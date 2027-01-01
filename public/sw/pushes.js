// Notes each push about a message as soon as it comes, and when its notification was there (src/features/lastPushes.tsx). One that's missing
// from the list never came. Only times: nothing about which message it was.
{
  const {change, withNote} = self.notes
  let last = 0
  /** `sentAt` is by the clock of our server, and missing from an older version of it. What it returns is for once the notification
   *  is there, or once it's clear that there's none because its conversation `wasOpen`. */
  self.notePush = (cache, sentAt) => {
    const from = Date.now()
    const at = last = Math.max(from, last + 1) // each has a time of its own, which it's known by
    const note = {at, agent: self.navigator.userAgent, ...(Number.isFinite(sentAt) && {late: from - sentAt})}
    const write = more => change(cache, '/pushes', (before = []) => withNote(before, {...note, ...more}))
    void write()
    return wasOpen => write(wasOpen ? {wasOpen} : {shown: Date.now() - from})
  }
}
