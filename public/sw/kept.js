// What a notification needs to know while achat is closed, and the notes about notifications. The page and the service worker both read and
// write it, by path, as in the browser's cache: `match`, `put`, `delete` and `keys`.
//
// It's in IndexedDB. On an iPad, a push can come to a second set of WebKit's processes while achat is still in memory. Each of them reads the
// list of what's in a cache only once, so neither saw what the other had written, until achat was started anew. Databases are read afresh each
// time. (Played in December 2026 with two WebKit browsers on one profile, scripts/browser/two-sets.scenario.mjs.)
{
  /** Not named like the engine's (PREFIX in src/engine/device.ts): signing out has to wait for those. */
  const [DATABASE, STORE] = ['kept-for-notifications', 'kept']
  /** Where it was before. Read if there's nothing new yet, because a page from before this goes on writing there. */
  const OLD = 'achat-room-names-v1'
  /** Safari's storage now and then never answers, and a notification has to be shown all the same. A page has time. */
  const ANSWER_MS = 'document' in globalThis ? 10_000 : 1500

  const within = async (work, otherwise) => {
    let timer
    const late = new Promise(resolve => { timer = setTimeout(resolve, ANSWER_MS, otherwise) })
    return Promise.race([work, late]).finally(() => clearTimeout(timer))
  }
  const LATE = Symbol('late')
  const inTime = async work => {
    const done = await within(work, LATE)
    if (done === LATE) throw new Error('The browser’s storage doesn’t answer.')
    return done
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
    opening.onsuccess = () => {
      const database = opening.result
      // Signing out deletes it. Whoever still has this one writes nothing any more, so nothing comes back.
      database.onversionchange = () => database.close()
      resolve(database)
    }
  })
  /** Resolves once it's on disk. */
  const act = (database, mode, ask) => inTime(new Promise((resolve, reject) => {
    const transaction = database.transaction(STORE, mode)
    const request = ask(transaction.objectStore(STORE))
    transaction.oncomplete = () => resolve(request.result)
    transaction.onabort = () => reject(transaction.error ?? new Error('The browser gave up.'))
  }))
  const placeIn = database => ({
    match: async path => {
      const text = await act(database, 'readonly', store => store.get(path))
      return text === undefined ? undefined : new Response(text)
    },
    put: async (path, response) => {
      const text = await response.text()
      await act(database, 'readwrite', store => store.put(text, path))
    },
    delete: async path => act(database, 'readwrite', store => store.delete(path)),
    keys: async () => (await act(database, 'readonly', store => store.getAllKeys())).map(path => ({url: new URL(path, 'https://kept.here').href})),
  })
  const NOWHERE = {match: async () => undefined, put: async () => {}, delete: async () => {}, keys: async () => []}

  /** Takes over what a version before this has left. */
  const move = async place => {
    if (!await caches.has(OLD)) return
    const old = await caches.open(OLD)
    for (const {url} of await place.match('/show') ? [] : await old.keys()) {
      const path = new URL(url).pathname
      const kept = await old.match(path)
      if (kept) await place.put(path, kept)
    }
    await caches.delete(OLD)
  }

  /** One connection for all, for as long as it works. */
  let current = null
  const connected = async mayCreate => {
    const database = await inTime(connect(mayCreate))
    if (!database) return null
    database.onclose = () => { current = null } // the browser's process for it has ended
    const place = placeIn(database)
    const {onversionchange} = database
    database.onversionchange = () => {
      current = null
      onversionchange()
    }
    return place
  }
  const opened = async mayCreate => {
    const mine = current ??= connected(mayCreate)
    try {
      const place = await mine
      if (!place && current === mine) current = null
      return place
    } catch (error) {
      if (current === mine) current = null
      throw error
    }
  }

  // Tests run the page's push code without a browser, where there's no `self`, or give it a place of their own.
  ;(typeof self === 'undefined' ? globalThis : self).keptForNotifications ??= {
    /** For the page. Makes it if it isn't there. */
    make: async () => {
      const place = await opened(true) ?? await opened(true) // the first one can have been somebody's who mustn't make it
      await move(place).catch(error => console.warn('What notifications knew before couldn’t be taken over', error))
      return place
    },
    /** For the service worker. After signing out there's nothing, and nothing is made. */
    open: async () => {
      const place = await opened(false).catch(() => null)
      if (place && await place.match('/show').catch(() => undefined)) return place
      return await caches.has(OLD).catch(() => false) ? caches.open(OLD) : NOWHERE
    },
    /** For signing out, from the page. Empty first, because something can keep the browser from deleting it. */
    forget: async () => {
      await caches.delete(OLD)
      if (!(await inTime(indexedDB.databases())).some(({name}) => name === DATABASE)) return
      const place = await opened(false)
      if (place) for (const {url} of await place.keys()) await place.delete(new URL(url).pathname)
      current = null
      await within(new Promise((resolve, reject) => {
        const deleting = indexedDB.deleteDatabase(DATABASE)
        deleting.onsuccess = () => resolve()
        deleting.onerror = () => reject(deleting.error)
      }))
    },
  }
}
