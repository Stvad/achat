// Notes about what happened with notifications, for whoever wants to say why something went wrong: `tap.js`, `texts.js` and `pushes.js` write them,
// and Settings shows them (src/features/notificationNotes.tsx). They stay on this device, and go with the rest on signing out. Never
// anything that tells which conversation or person it was about.
{
  const KEEP_MS = 1000
  const MOST = 20

  const pause = (ms, value) => new Promise(resolve => setTimeout(resolve, ms, value))
  const within = (ms, promise, otherwise) => Promise.race([promise.catch(() => otherwise), pause(ms, otherwise)])

  /** No notification waits longer than this to know which windows there are. */
  const LOOK_MS = 1000
  const openWindows = () => within(LOOK_MS, self.clients.matchAll({type: 'window', includeUncontrolled: true}), [])
  /** Only achat itself: other pages have this address too, and pages inside of achat's. */
  const windowsOfAchat = async () => (await self.clients.matchAll({type: 'window', includeUncontrolled: true}))
    .filter(({url, frameType}) => frameType !== 'nested' && new URL(url).pathname === '/')
  const tellPages = async message => (await within(LOOK_MS, windowsOfAchat(), [])).forEach(page => page.postMessage(message))
  const isVisible = ({visibilityState}) => visibilityState === 'visible'
  const seenAs = one => ({visible: isVisible(one), focused: one.focused, frozen: one.lifecycleState === 'frozen'})

  const read = async (cache, path) => (await (await cache).match(path))?.json()
  /** By path, the last change. The next one waits for it. */
  const turns = new Map()
  /** `cache` is where to keep things, opened before anything else: if signing out deletes it meanwhile, nothing comes back.
   *  If `to` gives nothing, it stays as it is. */
  const change = (cache, path, to) => {
    const turn = within(KEEP_MS, (turns.get(path) ?? Promise.resolve()).then(async () => {
      if (!await (await cache).match('/show')) return // somebody has signed out
      const next = to(await read(cache, path))
      if (next) await (await cache).put(path, Response.json(next))
    }))
    turns.set(path, turn)
    return turn
  }
  /** The last ones with this one, which can take the place of what was noted of the same thing before. */
  const withNote = (before, note) => [...before.filter(({at}) => at !== note.at), note].sort((one, other) => one.at - other.at).slice(-MOST)

  /** Whether something can be noted now, or why not, and how long that took. `change` says nothing of that, because a notification comes first. */
  const tryToNote = async cache => {
    const from = Date.now()
    const keep = async () => {
      if (!(await self.keptForNotifications.known()).length) return 'nothing is noted without a choice of what to show' // as in `change`
      const kept = await cache
      await kept.put('/tried', Response.json({at: from}))
      return (await read(kept, '/tried'))?.at === from ? undefined : 'not kept'
    }
    const failure = await keep().catch(({name, message}) => (name === 'Error' ? message : name))
    return {ms: Date.now() - from, ...(failure && {failure})}
  }
  let tried = Promise.resolve()
  /** Answers Settings (src/features/notesKeeper.ts), also since when this service worker is the one here. Several lists can ask at once, and one
   *  would find what another has written. */
  const sayHowNotesGo = async (port, cache, since) => {
    const mine = tried = tried.then(() => tryToNote(cache))
    port.postMessage({...await mine, since: await since})
  }

  self.notes = {pause, within, openWindows, windowsOfAchat, tellPages, isVisible, seenAs, read, change, withNote, sayHowNotesGo}
}
