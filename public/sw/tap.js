// Brings achat up after a tap on a notification.
//
// Neither `focus` nor `openWindow` can be trusted to say whether it worked. In Chrome on Android both can leave achat in the
// background without an error, and the second never answers for an installed app. So this goes by what's on the screen. Chrome also
// allows one of the two for each tap, whatever comes of it, so what's left to try waits for the next tap: the notification stays for that.
{
  /** To look and to wait for a window that's there. Safari allows nothing any more 2 seconds after the tap. Firefox on a computer allows
   *  only one, which is too short to wait: there a new window takes a second tap. */
  const OPEN_BY_MS = 1700
  const LOOK_MS = 600
  const UP_MS = 10_000
  /** A window can come up a little after its time. Later than that, somebody opened achat by hand. */
  const LATE_MS = 1500
  /** Chrome's permission ends 10 seconds after the tap. */
  const WAIT_MS = 4000
  const AGAIN_MS = 100
  const KEEP_MS = 1000
  const NOTES = 20

  const pause = (ms, value) => new Promise(resolve => setTimeout(resolve, ms, value))
  const within = (ms, promise, otherwise) => Promise.race([promise.catch(() => otherwise), pause(ms, otherwise)])

  /** Only achat itself: other pages have this address too, and pages inside of achat's. */
  const windowsOfAchat = async () => (await self.clients.matchAll({type: 'window', includeUncontrolled: true}))
    .filter(({url, frameType}) => frameType !== 'nested' && new URL(url).pathname === '/')
  const isVisible = ({visibilityState}) => visibilityState === 'visible'
  /** The window that's on the screen, as soon as there is one. */
  const upBy = async end => {
    for (;;) {
      const up = (await within(end() - Date.now(), windowsOfAchat(), [])).find(isVisible)
      if (up || Date.now() >= end()) return up
      await pause(AGAIN_MS)
    }
  }

  const readKept = async (cache, path) => (await (await cache).match(path))?.json()
  let turn = Promise.resolve()
  const change = (cache, path, to) => (turn = within(KEEP_MS, turn.then(async () => {
    if (await (await cache).match('/show')) await (await cache).put(path, Response.json(to(await readKept(cache, path)))) // or somebody has signed out
  })))

  /** Without anything that says which conversation it was. Settings shows them (src/features/notificationTaps.tsx), and a new window goes by
   *  them (src/app/openedByTap.ts). */
  const write = (cache, note) => change(cache, '/taps', (before = []) => [...before.filter(({at}) => at !== note.at), note].sort((one, other) => one.at - other.at).slice(-NOTES))

  const MINUTE = 60_000
  /** A window that was there didn't come up: in which browser, by version, and until when a tap opens a new one instead. That's `ms` long,
   *  and longer each time it still doesn't come up, because a tap is lost with each try. Null once it did. */
  let failure
  const setFailure = (cache, to) => {
    failure = to
    void change(cache, '/stuck', () => to)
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
    const [windows, failed] = await Promise.all([
      within(LOOK_MS, windowsOfAchat(), []),
      failure !== undefined ? failure : within(LOOK_MS, readKept(cache, '/stuck')),
    ])
    const note = {
      at, agent: browser, looked: Date.now() - from, tried: [], up: null,
      windows: windows.map(one => ({visible: isVisible(one), focused: one.focused, frozen: one.lifecycleState === 'frozen'})),
    }
    const attempt = (did, act) => {
      const [started, step] = [Date.now(), {did}]
      note.tried.push(step)
      const answered = act().then(() => 'done', error => error?.name ?? 'failed').then(ended => Object.assign(step, {ended, ms: Date.now() - started}).ended)
      void write(cache, note) // now, because the browser can end the service worker before the tap is over
      return answered
    }

    const inSight = windows.find(isVisible)
    const toFocus = inSight ?? (failed?.browser === browser && Date.now() < failed.until ? undefined : windows[0])
    let up
    if (toFocus) {
      if (message) toFocus.postMessage(message)
      void attempt('focus', () => toFocus.focus())
      up = await upBy(() => from + OPEN_BY_MS)
      if (!up) setFailure(cache, nextFailure(browser, failed))
      else if (failed && !inSight) setFailure(cache, null)
    }
    if (!up) {
      let [isRefused, end] = [false, Date.now() + UP_MS]
      void attempt('open', () => self.clients.openWindow(address)).then(ended => {
        isRefused = ended !== 'done'
        if (isRefused) end = Date.now() + LATE_MS
        settle()
      })
      up = await upBy(() => end)
      if (isRefused && coming !== mine) up = undefined // a later tap did that
      // It was only slow. After opening one nobody can tell, because in Chrome that can be the window that was there.
      if (isRefused && up) setFailure(cache, null)
      if (!up && !toFocus && failed) setFailure(cache, {...failed, until: 0}) // neither works, so the next tap tries the other one again
    }
    settle()
    if (up) onUp()
    await write(cache, Object.assign(note, {up: !!up, ms: Date.now() - at}))
  }
}
