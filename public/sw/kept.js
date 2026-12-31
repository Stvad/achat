// What a notification needs to know while achat is closed, and the notes about notifications. The page and the service worker both read and
// write it, by path, as in the browser's cache: `match`, `put`, `delete` and `keys`.
//
// It's in IndexedDB. On an iPad, a push can come to a second set of WebKit's processes while achat is still in memory. Each of them reads the
// list of what's in a cache only once, so neither saw what the other had written, until achat was started anew. Databases are read afresh each
// time. (Played in December 2026 with two WebKit browsers on one profile, scripts/browser/two-sets.scenario.mjs.)
{
  /** Not named like the engine's (PREFIX in src/engine/device.ts): signing out has to wait for those. */
  const [DATABASE, STORE] = ['kept-for-notifications', 'kept']
  /** Beside the paths, another one after each signing out. Whoever still has a place from before that neither reads nor writes in the next one. */
  const MADE = 'made'
  /** Where it was in versions before this. One of those can be open in another tab, or be back, and then goes on writing there. */
  const OLD = 'achat-room-names-v1'
  /** Safari's storage now and then never answers, and a notification has to be shown all the same. A page has time. */
  const ANSWER_MS = 'document' in globalThis ? 10_000 : 1500
  /** Signing out waits 10 seconds for all of this (src/engine/device.ts), which takes two steps. */
  const FORGET_MS = 3000

  const inTime = async (work, ms = ANSWER_MS) => {
    let timer
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('The browser’s storage doesn’t answer.')), ms) })
    return Promise.race([work, late]).finally(() => clearTimeout(timer))
  }

  /** Null if there's none, and it mustn't be made. */
  const connect = mayCreate => new Promise((resolve, reject) => {
    const opening = indexedDB.open(DATABASE, 1)
    let isMissing = false
    opening.onupgradeneeded = () => {
      isMissing = !mayCreate
      if (mayCreate) opening.result.createObjectStore(STORE)
      else opening.transaction.abort()
    }
    opening.onerror = () => (isMissing ? resolve(null) : reject(opening.error))
    opening.onsuccess = () => resolve(opening.result)
  })
  /** One transaction, on a connection of its own, because one that got stuck would stay so. `work` returns what gives the answer once it's on
   *  disk. Null if there's no database. Whatever takes too long isn't done later either. */
  const act = (mode, work, {mayCreate = false, ms} = {}) => {
    let [isLate, transaction] = [false, null]
    const run = async () => {
      const database = await connect(mayCreate)
      if (!database) return null
      try {
        if (isLate) return null
        return await new Promise((resolve, reject) => {
          transaction = database.transaction(STORE, mode)
          const answer = work(transaction.objectStore(STORE))
          transaction.oncomplete = () => resolve(answer?.())
          transaction.onabort = () => reject(transaction.error ?? new Error('The browser gave up, or somebody has signed out.'))
        })
      } finally {
        database.close()
      }
    }
    return inTime(run(), ms).catch(error => {
      isLate = true
      try {
        transaction?.abort()
      } catch {
        // It's over already.
      }
      throw error
    })
  }
  /** For who has signed in when it was `made`. */
  const actIn = async (made, mode, work) => {
    const done = await act(mode, store => {
      store.get(MADE).onsuccess = ({target}) => { if (target.result !== made) store.transaction.abort() }
      return work(store)
    })
    if (done === null) throw new Error('Somebody has signed out.')
    return done
  }
  const placeOf = made => {
    const here = (mode, work) => actIn(made, mode, work)
    return {
      match: async path => {
        const text = await here('readonly', store => {
          const asked = store.get(path)
          return () => asked.result
        })
        return text === undefined ? undefined : new Response(text)
      },
      put: async (path, response) => {
        const text = await response.text()
        await here('readwrite', store => void store.put(text, path))
        // Written last (`rememberRooms` in src/features/messagePush.ts), so from now on all of it is newer than that.
        if (path === '/rooms') await dropOld().catch(error => console.warn('What notifications knew before is still there', error))
      },
      delete: async path => here('readwrite', store => void store.delete(path)),
      keys: async () => (await here('readonly', store => {
        const asked = store.getAllKeys()
        return () => asked.result
      })).filter(path => path !== MADE).map(path => ({url: new URL(path, 'https://kept.here').href})),
    }
  }
  const NOWHERE = {match: async () => undefined, put: async () => {}, delete: async () => {}, keys: async () => []}

  /** Null if there's none. */
  const openOld = async () => {
    if (!await inTime(caches.has(OLD))) return null
    const old = await inTime(caches.open(OLD))
    return {
      match: path => inTime(old.match(path)), put: (path, response) => inTime(old.put(path, response)),
      delete: path => inTime(old.delete(path)), keys: () => inTime(old.keys()),
    }
  }
  const dropOld = async ms => inTime(caches.delete(OLD), ms)
  /** All or nothing, and only to where there's no choice yet. */
  const takeOver = async made => {
    const old = await openOld()
    if (!old) return
    const paths = (await old.keys()).map(({url}) => new URL(url).pathname)
    const all = await Promise.all(paths.map(async path => [path, await (await old.match(path)).text()]))
    await actIn(made, 'readwrite', store => {
      store.get('/show').onsuccess = ({target}) => { if (target.result === undefined) for (const [path, text] of all) store.put(text, path) }
    })
  }

  // Tests run the page's push code without a browser, where there's no `self`, or give it a place of their own.
  ;(typeof self === 'undefined' ? globalThis : self).keptForNotifications ??= {
    /** For the page. Makes it if it isn't there, with what a version before this has left. */
    make: async () => {
      const mine = String(Math.random())
      const {made, isNew} = await act('readwrite', store => {
        const [made, show] = [store.get(MADE), store.get('/show')]
        made.onsuccess = () => { if (made.result === undefined) store.put(mine, MADE) }
        return () => ({made: made.result ?? mine, isNew: show.result === undefined})
      }, {mayCreate: true})
      if (isNew) await takeOver(made).catch(error => console.warn('What notifications knew before couldn’t be taken over', error))
      return placeOf(made)
    },
    /** For the service worker. After signing out there's nothing, and nothing is made. */
    open: async () => {
      const made = await act('readonly', store => {
        const asked = store.get(MADE)
        return () => asked.result
      }).catch(() => undefined)
      return typeof made === 'string' ? placeOf(made) : await openOld().catch(() => null) ?? NOWHERE
    },
    /** What the person `chosen` has, and what's known of the `rooms`. Nothing after signing out. Two if a version before this has written since:
     *  nobody can say which is newer, so the lesser counts. Rejects if it can't be read, which mustn't pass for that nothing is known. */
    known: async () => {
      const PATHS = ['/show', '/rooms']
      const before = async () => {
        const old = await openOld()
        return old && Promise.all(PATHS.map(async path => (await old.match(path))?.text()))
      }
      const [here, old, isThere] = await Promise.allSettled([act('readonly', store => {
        const asked = PATHS.map(path => store.get(path))
        return () => asked.map(({result}) => result)
      }), before(), inTime(caches.has(OLD))])
      if (here.status === 'rejected') throw here.reason
      if (old.status === 'rejected' && (isThere.value || !here.value?.[0])) throw old.reason
      return [here.value, old.value].flatMap(one => (one?.[0] ? {chosen: JSON.parse(one[0]) ?? {}, rooms: JSON.parse(one[1] ?? '{}') ?? {}} : []))
    },
    /** For signing out, from the page. It's emptied first, because something can keep the browser from deleting it. Each step is tried whatever
     *  comes of the others, and only while it's still `wanted`: after waiting, what's there can be the next login's. */
    forget: async (wanted = () => true) => {
      const forgetHere = async () => {
        const failure = await act('readwrite', store => { if (wanted()) store.clear() }, {ms: FORGET_MS}).then(() => null, error => error)
        if (!wanted()) return
        await inTime(new Promise((resolve, reject) => {
          const deleting = indexedDB.deleteDatabase(DATABASE)
          deleting.onsuccess = () => resolve()
          deleting.onerror = () => reject(deleting.error)
        }), FORGET_MS).catch(() => { if (failure) throw failure }) // or it's empty, which is enough
      }
      const results = await Promise.allSettled([forgetHere(), wanted() && dropOld(FORGET_MS)])
      const failed = results.find(({status}) => status === 'rejected')
      if (failed) throw failed.reason
    },
  }
}
