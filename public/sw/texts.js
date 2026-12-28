// Notes why a notification came without the text of its message, and how many encrypted messages came with it (src/features/missingTexts.tsx).
{
  const LOOK_MS = 600
  const {within, windowsOfAchat, seenAs, change, withNote} = self.notes

  let last = 0
  /** Each has a time of its own, which it's known by. */
  const now = () => (last = Math.max(Date.now(), last + 1))

  /** Begins when a push comes. What it returns wants what `readMessage` in public/sw.js found out, once the notification is there. */
  self.beginText = (cache, {event}) => {
    const [from, at] = [Date.now(), now()]
    const looking = within(LOOK_MS, windowsOfAchat())
    const write = to => change(cache, '/texts', (before = {since: at, shown: 0, notes: []}) => ({...before, ...to(before)}))
    return async ({told, why, error, looked, later}) => {
      if (told?.text) return event?.type === 'm.room.encrypted' ? write(({shown}) => ({shown: shown + 1})) : undefined
      if (!why) return // the choice was another one when the message was to be read
      const note = {at, agent: self.navigator.userAgent, why, error, looked, ms: Date.now() - from, windows: (await looking)?.map(seenAs)}
      // Not waited for with the push: Safari may count one that takes long as one that showed nothing. If it ends the service worker
      // before that, the note just doesn't say.
      // Only while it's still there: the list may be somebody else's by then.
      void later?.then(more => change(cache, '/texts', kept => kept?.notes.some(one => one.at === at) && {...kept, notes: withNote(kept.notes, {...note, ...more})}))
      await write(({notes}) => ({notes: withNote(notes, note)}))
    }
  }
}
