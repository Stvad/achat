// Brings achat up after a tap on a notification.
//
// Neither `focus` nor `openWindow` can be trusted to say whether it worked. In Chrome on Android both can leave achat in the
// background without an error, and the second never answers for an installed app. So this goes by what's on the screen. Chrome also
// allows one of the two for each tap, whatever comes of it, so what's left to try waits for the next tap: the notification stays for that.
{
  /** Safari allows nothing any more 2 seconds after the tap, so there has to be time to open a window after these two. */
  const LOOK_MS = 600
  const FOCUS_MS = 1200
  const UP_MS = 10_000
  const AGAIN_MS = 100
  const NOTES = 20

  const pause = (ms, value) => new Promise(resolve => setTimeout(resolve, ms, value))
  const within = (ms, promise, otherwise) => Promise.race([promise.catch(() => otherwise), pause(ms, otherwise)])

  /** Only achat itself: other pages have this address too, and pages inside of achat's. */
  const windowsOfAchat = async () => (await self.clients.matchAll({type: 'window', includeUncontrolled: true}))
    .filter(({url, frameType}) => frameType !== 'nested' && new URL(url).pathname === '/')
  const isVisible = ({visibilityState}) => visibilityState === 'visible'

  const isUpWithin = async ms => {
    for (const end = Date.now() + ms; ;) {
      if ((await within(AGAIN_MS, windowsOfAchat(), [])).some(isVisible)) return true
      if (Date.now() >= end) return false
      await pause(AGAIN_MS)
    }
  }

  const readKept = async (cache, path) => (await (await cache)?.match(path))?.json()
  let turn = Promise.resolve()
  const change = (cache, path, to) => (turn = turn.then(async () => (await cache)?.put(path, Response.json(to(await readKept(cache, path))))).catch(() => {}))

  /** Without anything that says which conversation it was. Settings shows them (src/features/notificationTaps.tsx). */
  const write = (cache, note) => change(cache, '/taps', (before = []) => [...before.filter(({at}) => at !== note.at), note].slice(-NOTES))

  /** The browser, by version, in which a window that was there didn't come up last. An update can repair that. */
  let stuckIn
  const setStuck = (cache, browser) => {
    stuckIn = browser
    void change(cache, '/stuck', () => browser)
  }
  let taps = 0

  /** Goes to `address`, or has the window that's there go to where `message` says. Resolves with whether achat is on the screen.
   *  `opened` is where to keep things: if signing out deletes it meanwhile, nothing comes back. */
  self.bringUp = async ({address, message}, opened) => {
    const [at, tap, browser] = [Date.now(), ++taps, self.navigator.userAgent]
    const cache = opened.catch(() => undefined)
    const [windows, stuck] = await Promise.all([
      within(LOOK_MS, windowsOfAchat(), []),
      stuckIn ?? within(LOOK_MS, readKept(cache, '/stuck')),
    ])
    const note = {
      at, agent: browser, looked: Date.now() - at, tried: [], up: null,
      windows: windows.map(one => ({visible: isVisible(one), focused: one.focused, frozen: one.lifecycleState === 'frozen'})),
    }
    const attempt = (did, act) => {
      const [started, step] = [Date.now(), {did}]
      note.tried.push(step)
      act().then(() => 'done', error => error?.name ?? 'failed').then(ended => Object.assign(step, {ended, ms: Date.now() - started}))
      void write(cache, note) // now, because the browser can end the service worker before the tap is over
      return step
    }

    const inSight = windows.find(isVisible)
    const toFocus = inSight ?? (stuck === browser ? undefined : windows[0])
    let isUp = false
    let opening
    if (toFocus) {
      if (message) toFocus.postMessage(message)
      if (!inSight) setStuck(cache, browser) // until it has come up, for a tap that comes meanwhile
      attempt('focus', () => toFocus.focus())
      isUp = await isUpWithin(FOCUS_MS)
    }
    if (!isUp) {
      opening = attempt('open', () => self.clients.openWindow(address))
      isUp = await isUpWithin(UP_MS)
    }
    const wasRefused = opening?.ended !== undefined && opening.ended !== 'done'
    if (!inSight && toFocus && isUp && taps === tap && (!opening || wasRefused)) setStuck(cache, '')
    if (!toFocus && !isUp) setStuck(cache, '') // neither works, so the next tap tries the other one again
    await write(cache, Object.assign(note, {up: isUp, ms: Date.now() - at}))
    return isUp
  }
}
