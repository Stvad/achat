// Brings achat up after a tap on a notification.
//
// Neither `focus` nor `openWindow` can be trusted to say whether it worked. In Chrome on Android both can leave achat in the
// background without an error, and the second never answers for an installed app. Chrome also calls a window visible as soon as it's
// asked to focus it, whether or not Android brings it up. So the page itself says when it's on the screen, and in the conversation that
// the tap was for (src/app/taps.ts). Chrome allows one of the two for each tap, whatever comes of it, so what's left to try waits for the next
// tap: the notification stays for that.
{
  /** To look and to wait for a window that's there. Safari allows nothing any more 2 seconds after the tap. Firefox on a computer allows
   *  only one, which is too short to wait: there a new window takes a second tap. */
  const OPEN_BY_MS = 1700
  const LOOK_MS = 600
  const UP_MS = 10_000
  /** A window can come up a little after its time. Later than that, it was more likely somebody who opened achat by hand. */
  const LATE_MS = 1500
  /** From the screen to the right conversation. achat may still be starting its engine. */
  const THERE_MS = 10_000
  /** Chrome's permission ends 10 seconds after the tap. */
  const WAIT_MS = 4000
  const AGAIN_MS = 100

  const {pause, within, windowsOfAchat, isVisible, seenAs, read: readKept, change} = self.notes
  /** Each page that can say whether it's on the screen has one of these. Browsers don't say which page has it: Chrome gives another id than
   *  for the window. */
  const TELLS = 'achat-tells-if-seen'
  const countTelling = async () => (await self.navigator.locks.query()).held.filter(({name}) => name === TELLS).length

  /** To ask pages whether they're on the screen, each once. `pages` is what they said, for the note: after how many milliseconds the browser
   *  called it `visible`, and the page `heard` the question, had `drawn` something, was `elsewhere` then or hadn't heard of the tap, was `onWay`
   *  to where `message` leads, and `there`. Only one that the tap `isFor` counts, and one that `mayGo` goes there if it isn't. */
  const askPages = (message, isFor, mayGo) => {
    const [at, asked, pages] = [Date.now(), new Map(), []]
    const [drawn, there] = [Promise.withResolvers(), Promise.withResolvers()]
    const ask = client => {
      if (!asked.has(client.id)) {
        const {port1, port2} = new MessageChannel()
        const said = {}
        port1.onmessage = ({data}) => {
          said[data] = Date.now() - at
          if (data === 'drawn' && isFor(client)) drawn.resolve(client)
          if (data === 'there') there.resolve(true)
        }
        client.postMessage({isSeen: true, mayGo: mayGo(client), to: message, at}, [port2])
        asked.set(client.id, said)
        pages.push(said)
      }
      if (isVisible(client)) asked.get(client.id).visible ??= Date.now() - at
    }
    /** The one that the browser's word has to be enough for: an older page doesn't know the question, and one that's still starting can't
     *  hear it. Not if a page that knows it is silent, too, because it could be that one. */
    const look = async () => {
      const [windows, telling] = await Promise.all([windowsOfAchat(), within(LOOK_MS, countTelling(), 0)])
      windows.forEach(ask)
      if (telling > pages.filter(({heard}) => heard !== undefined).length) return undefined
      return windows.filter(isVisible).find(({id}) => {
        const said = asked.get(id)
        if (said.heard === undefined) said.mayBeOld = true
        return said.mayBeOld
      })
    }
    /** The window that's on the screen, as soon as there is one. */
    const upBy = async end => {
      for (;;) {
        const up = await Promise.race([drawn.promise, within(end() - Date.now(), look())])
        if (up || Date.now() >= end()) return up
        await pause(AGAIN_MS)
      }
    }
    /** Whether that's in the right conversation, as soon as it is. Nobody can tell of an older page. After a while it's enough that it has
     *  gone there: achat may not be able to show it, such as a room that this person has left. */
    const isThere = async ({id}) => asked.get(id).mayBeOld || await within(THERE_MS, there.promise) || pages.some(({onWay}) => onWay !== undefined)
    return {pages, upBy, isThere}
  }

  /** A page that's on the screen answers in a moment, unless it's very busy. */
  const SEEN_MS = 1000
  /** What each page on the screen answers to a question, a second later at most: the first of its messages that `read` makes something of. */
  const answersTo = async (question, read) => {
    const isOver = pause(SEEN_MS)
    const windows = await within(SEEN_MS, windowsOfAchat(), [])
    return Promise.all(windows.filter(isVisible).map(client => Promise.race([isOver, new Promise(resolve => {
      const {port1, port2} = new MessageChannel()
      port1.onmessage = ({data}) => {
        const answer = read(data)
        if (answer !== undefined) resolve(answer)
      }
      client.postMessage({...question, at: Date.now()}, [port2])
    })])))
  }
  /** The conversations that are open in front of somebody (`Place` in src/app/openPlaces.ts), by what all pages on the screen say, and null if nobody
   *  is there. The browser's word for the screen isn't enough: it can be on a computer that was left alone, and Chrome on Android calls a window visible
   *  that never came up. One that says nothing in time doesn't count, because a notification too many is better than none. */
  self.openPlaces = async () => {
    const there = (await answersTo({isSeen: true, saysOpen: true}, data => {
      if (data === 'nobody') return null
      if (data === 'drawn') return [] // an older page, where somebody is, but it can't say where
      return Array.isArray(data?.open) ? data.open : undefined
    })).filter(Array.isArray)
    return there.length ? there.flat() : null
  }
  /** In which thread a message is, by what a page finds out (src/features/messageNotifications.tsx). Null for the room itself, and undefined if none can
   *  say so in time. */
  self.threadOf = async ({roomId, eventId}) =>
    (await answersTo({whereIs: {roomId, eventId}}, data => data)).find(answer => answer)?.thread

  /** Settings shows them (src/features/notificationTaps.tsx), and a new window goes by them (src/app/openedByTap.ts). */
  const write = (cache, note) => change(cache, '/taps', (before = []) => self.notes.withNote(before, note))

  const MINUTE = 60_000
  /** A window that was there didn't come up: in which browser, by version, and until when a tap opens a new one instead. That's `ms` long,
   *  and longer each time it still doesn't come up, because a tap is lost with each try. Null once it did. */
  let failure
  const setFailure = (cache, to) => {
    failure = to
    void change(cache, '/stuck', () => to ?? {}) // or `change` would leave it as it is
  }
  const nextFailure = (browser, before) => {
    const ms = before?.browser === browser ? before.ms * 8 : 10 * MINUTE
    return {browser, ms, until: Date.now() + ms}
  }

  /** Until the tap before this one has brought achat up, or can't any more. Somebody who taps again doesn't want two windows. */
  let coming

  /** Goes to `address`, or has the window that's there go to where `message` says. Calls `onUp` once achat is on the screen.
   *  `cache` is where to keep things, already being opened: if signing out deletes it meanwhile, nothing comes back. */
  self.bringUp = async ({address, message}, cache, onUp) => {
    const [at, browser] = [Date.now(), self.navigator.userAgent]
    const before = coming
    let settle
    const mine = coming = new Promise(resolve => { settle = resolve })
    if (before) await within(WAIT_MS, before)
    const from = Date.now()
    /** By `at`, a page knows that it has followed this tap already, and by `address` that the tap opened it. */
    const where = message && {...message, at, address}
    const [windows, failed] = await Promise.all([
      within(LOOK_MS, windowsOfAchat(), []),
      failure !== undefined ? failure : within(LOOK_MS, readKept(cache, '/stuck')),
    ])
    let toFocus
    // Not one that somebody has beside it, for something else.
    const isFor = ({id}) => id === toFocus?.id || !windows.some(one => one.id === id)
    // Before it's clear which one, any that draws will do. A window that a later tap opened leads elsewhere.
    const {pages, upBy, isThere} = askPages(where, client => !toFocus || isFor(client), client => isFor(client) && coming === mine)
    const note = {
      at, agent: browser, looked: Date.now() - from, tried: [], up: null,
      windows: windows.map(seenAs), pages,
    }
    const attempt = (did, act) => {
      const [started, step] = [Date.now(), {did}]
      note.tried.push(step)
      const answered = act().then(() => 'done', error => error?.name ?? 'failed').then(ended => Object.assign(step, {ended, ms: Date.now() - started}).ended)
      void write(cache, note) // now, because the browser can end the service worker before the tap is over
      return answered
    }

    const isFailing = failed?.browser === browser && Date.now() < failed.until
    let inSight = windows.find(isVisible)
    if (inSight && isFailing) { // it may only count as visible since then
      const end = Date.now() + LOOK_MS
      inSight = await upBy(() => end)
    }
    toFocus = inSight ?? (isFailing ? undefined : windows[0])
    let up
    if (toFocus) {
      if (where) toFocus.postMessage(where) // the page may hear it only much later
      void attempt('focus', () => toFocus.focus())
      up = await upBy(() => from + OPEN_BY_MS)
      if (!up) setFailure(cache, nextFailure(browser, failed))
      else if (failed?.browser && !(inSight && isFailing)) setFailure(cache, null)
    }
    if (!up) {
      let [isOver, end] = [false, Date.now() + UP_MS]
      const giveUp = () => {
        isOver = true
        end = Date.now() + LATE_MS
        settle()
      }
      // One that the browser calls visible may only be slow to draw. A second one would then take its place for nothing.
      if (toFocus && pages.some(({visible}) => visible !== undefined)) giveUp()
      else void attempt('open', () => self.clients.openWindow(address)).then(ended => { if (ended !== 'done') giveUp() })
      up = await upBy(() => end)
      if (isOver) {
        if (coming !== mine) up = undefined // a later tap did that
        if (up && toFocus) setFailure(cache, null) // it was only slow
      } else if (!up && !toFocus && failed) setFailure(cache, {...failed, until: 0}) // neither works, so the next tap tries the other one again
    }
    settle()
    Object.assign(note, {up: !!up, ms: Date.now() - at})
    if (up && await isThere(up)) onUp()
    await write(cache, note)
  }
}
