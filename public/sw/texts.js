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
    const NONE = {since: at, shown: 0, notes: []}
    /** `isFilled` if the text came after all. `asked` if an open achat's login was missing for it, with what that answered (hears.js).
     *  It `heard` that only if it was still in the background: once somebody opens it, it hears everything. */
    const withThis = (kept, note) => ({...kept, notes: withNote(kept.notes, note), ...(note.isFilled && {filled: (kept.filled ?? 0) + 1}),
      ...(note.asked && {asked: (kept.asked ?? 0) + 1, heard: (kept.heard ?? 0) + (note.asked.hidden === undefined ? 0 : 1)})})
    return async ({told, soon, ...found}) => {
      const {why, later} = found
      if (told?.text && later === undefined) return event?.type === 'm.room.encrypted' ? change(cache, '/texts', (kept = NONE) => ({...kept, shown: kept.shown + 1})) : undefined
      if (!why) return // the choice was another one when the message was to be read
      const note = {at, agent: self.navigator.userAgent, ...found, ...(told?.text && {isFilled: true}), ms: Date.now() - from, windows: (await looking)?.map(seenAs)}
      // Not waited for here, because the push has to end. If the browser ends the service worker before that, the note just doesn't say.
      // Only while it's still there: the list may be somebody else's by then.
      void soon?.then(more => change(cache, '/texts', kept => kept?.notes.some(one => one.at === at) && withThis(kept, {...note, ...more})))
      await change(cache, '/texts', (kept = NONE) => withThis(kept, note))
    }
  }
}
