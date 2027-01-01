// What a notification needs to know while achat is closed, and the notes about notifications. The page and the service worker both read and
// write it, by path, as in the browser's cache: `match`, `put`, `delete` and `keys`.
//
// It's in IndexedDB. On an iPad, a push can come to a second set of WebKit's processes while achat is still in memory. Each of them reads the
// list of what's in a cache only once, so neither saw what the other had written, until achat was started anew. Databases are read afresh each
// time. That iPads do this is concluded from what Settings showed there. What follows from it was played in December 2026 with two WebKit
// browsers on one profile (scripts/browser/two-sets.scenario.mjs).
{
  /** Not named like the engine's (PREFIX in src/engine/device.ts): signing out has to wait for those. */
  const [DATABASE, STORE] = ['kept-for-notifications', 'kept']
  /** Beside the paths, another one after each signing out. Whoever still has a place from before that neither reads nor writes in the next one. A
   *  database without it means that somebody has signed out, and then nothing from before this counts any more. */
  const MADE = 'made'
  /** Where it was in versions before this. One of those can be open in another tab, or be back, and then goes on writing there. */
  const OLD = 'achat-room-names-v1'
  /** Safari's storage now and then never answers, and a notification has to be shown all the same. A page has time. */
  const ANSWER_MS = 'document' in globalThis ? 10_000 : 1500
  /** For each of the three steps to what's in the cache, or one that hangs would leave no time for the database. */
  const OLD_MS = ANSWER_MS / 3
  /** Signing out waits 10 seconds for all of this (src/engine/device.ts), which takes two steps. */
  const FORGET_MS = 2000

  const inTime = async (work, ms = ANSWER_MS) => {
    let timer
    const late = new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('The browser’s storage doesn’t answer.')), ms) })
    return Promise.race([work, late]).finally(() => clearTimeout(timer))
  }

  /** Once it was found. It's never deleted, unless it can't be emptied. */
  let isThere = false
  /** Null if there's none, unless it's to be `made`, with that in it. Otherwise it's listed first, because opening one that's missing makes a file
   *  and removes it again. In WebKit, that can hit the one that the page is making in another set of processes. */
  const connect = async made => {
    if (!made && !isThere && !(await indexedDB.databases()).some(({name}) => name === DATABASE)) return null
    return new Promise((resolve, reject) => {
      const opening = indexedDB.open(DATABASE, 1)
      let isMissing = false
      opening.onupgradeneeded = () => {
        isMissing = !made // it was deleted since
        if (made) opening.result.createObjectStore(STORE).put(made, MADE)
        else opening.transaction.abort()
      }
      opening.onerror = () => (isMissing ? resolve(null) : reject(opening.error))
      opening.onsuccess = () => {
        isThere = true
        resolve(opening.result)
      }
    })
  }
  class SignedOut extends Error {}
  /** Goes up when this page signs out. What it had begun before that ends then, also what makes the database, which has no mark to go by yet. */
  let logins = 0
  /** Until all that this page has begun to make is there, or isn't going to be. */
  let making = Promise.resolve()
  /** While both sets of WebKit's processes are at the file, about 1 of 20 fails: “Unable to open database file on disk”. Mostly the next one works, and on
   *  a busy computer it has taken more than four. */
  const [TRIES, AGAIN_MS] = [10, 50]
  /** When all of them failed. A notification looks here up to four times, one after the other, and mustn't come later because the storage is broken for good.
   *  So for a while each look gets one try, until one works. Signing out always gets all. */
  let gaveUpAt = -Infinity
  const ONE_TRY_MS = 5000
  /** One transaction, on a connection of its own, because one that got stuck would stay so. `work` returns what gives the answer once it's on
   *  disk. Null if there's no database. Whatever takes too long isn't done later either. With `made`, it's only for that place. `toMake` is
   *  for one that isn't there. `login` is which of the `logins` it's for, or null for any. */
  const act = (mode, work, {toMake, ms, made, login = logins} = {}) => {
    let [isLate, transaction] = [false, null]
    const mayGoOn = () => { if (login !== null && login !== logins) throw new SignedOut('Somebody has signed out.') }
    const once = async () => {
      mayGoOn() // or trying again would make the database after that
      const database = await connect(toMake)
      if (!database) return null
      try {
        if (isLate) return null
        mayGoOn()
        return await new Promise((resolve, reject) => {
          transaction = database.transaction(STORE, mode)
          const store = transaction.objectStore(STORE)
          let isOver = false
          if (made) store.get(MADE).onsuccess = ({target}) => {
            isOver = target.result !== made
            if (isOver) transaction.abort()
          }
          const answer = work(store)
          transaction.oncomplete = () => resolve(answer?.())
          transaction.onabort = ({target}) => reject(isOver ? new SignedOut('Somebody has signed out.') : target.error ?? new Error('The browser gave up.'))
        })
      } finally {
        database.close()
      }
    }
    const insist = async () => {
      const most = login !== null && Date.now() - gaveUpAt < ONE_TRY_MS ? 1 : TRIES
      for (let tried = 1; ; tried++) {
        try {
          const answer = await once()
          gaveUpAt = -Infinity
          return answer
        } catch (error) {
          if (isLate || error instanceof SignedOut) throw error
          if (tried === most) {
            if (most === TRIES) gaveUpAt = Date.now()
            throw error
          }
        }
        await new Promise(resolve => setTimeout(resolve, AGAIN_MS))
      }
    }
    return inTime(insist(), ms).catch(error => {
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
  const actIn = async ({made, login}, mode, work) => {
    const done = await act(mode, work, {made, login})
    if (done === null) throw new SignedOut('Somebody has signed out.')
    return done
  }
  const placeOf = (made, login = logins) => {
    const here = (mode, work) => actIn({made, login}, mode, work)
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
        if (path === '/rooms') await dropOld().catch(stillThere)
      },
      delete: async path => here('readwrite', store => void store.delete(path)),
      keys: async () => (await here('readonly', store => {
        const asked = store.getAllKeys()
        return () => asked.result
      })).filter(path => path !== MADE),
    }
  }
  const NOWHERE = {match: async () => undefined, put: async () => {}}

  /** Null if there's none. */
  const openOld = async (isInOld = inTime(caches.has(OLD), OLD_MS)) => {
    if (!await isInOld) return null
    const old = await inTime(caches.open(OLD), OLD_MS)
    return {match: path => inTime(old.match(path), OLD_MS), put: (path, response) => inTime(old.put(path, response), OLD_MS), keys: () => inTime(old.keys(), OLD_MS)}
  }
  const dropOld = async ms => inTime(caches.delete(OLD), ms)
  const stillThere = error => console.warn('What notifications knew before is still there', error)
  /** All or nothing, and only to where there's no choice yet. */
  const takeOver = async of => {
    const old = await openOld()
    if (!old) return
    const paths = (await old.keys()).map(({url}) => new URL(url).pathname)
    const all = await Promise.all(paths.map(async path => [path, await (await old.match(path)).text()]))
    await actIn(of, 'readwrite', store => {
      store.get('/show').onsuccess = ({target}) => { if (target.result === undefined) for (const [path, text] of all) store.put(text, path) }
    })
  }

  // Tests run the page's push code without a browser, where there's no `self`, or give it a place of their own.
  ;(typeof self === 'undefined' ? globalThis : self).keptForNotifications ??= {
    /** For the page. Makes it if it isn't there, with what a version before this has left. Rejects if that can't be taken over: written without
     *  it, the next choice would drop what an extension wants of a room (`looks` in src/features/messagePush.ts). */
    make: async () => {
      const [mine, login] = [String(Math.random()), logins]
      const mark = act('readwrite', store => {
        const [made, show] = [store.get(MADE), store.get('/show')]
        made.onsuccess = () => { if (made.result === undefined) store.put(mine, MADE) }
        return () => ({made: made.result, isNew: show.result === undefined})
      }, {toMake: mine})
      making = Promise.allSettled([making, mark])
      const {made, isNew} = await mark
      if (!made) await dropOld().catch(stillThere) // what's there still is the last person's
      else if (isNew) await takeOver({made, login})
      return placeOf(made ?? mine, login)
    },
    /** For the service worker. After signing out there's nothing, and nothing is made. */
    open: () => inTime((async () => {
      const made = await act('readonly', store => {
        const asked = store.get(MADE)
        return () => asked.result
      })
      return made ? placeOf(made) : made === null ? await openOld() : null
    })()).catch(() => null).then(place => place ?? NOWHERE),
    /** What the person `chosen` has, and what's known of the `rooms`. Nothing after signing out. Two if a version before this has written since:
     *  nobody can say which is newer, so the lesser counts. Rejects if it can't be read, which mustn't pass for that nothing is known. */
    known: () => inTime((async () => {
      const PATHS = ['/show', '/rooms']
      const isInOld = inTime(caches.has(OLD), OLD_MS)
      const before = async () => {
        const old = await openOld(isInOld)
        return old && Promise.all(PATHS.map(async path => (await old.match(path))?.text()))
      }
      const [here, old, wasInOld] = await Promise.allSettled([act('readonly', store => {
        const asked = [...PATHS, MADE].map(path => store.get(path))
        return () => asked.map(({result}) => result)
      }), before(), isInOld])
      if (here.status === 'rejected') throw here.reason
      if (here.value && !here.value[2]) return []
      if (old.status === 'rejected' && (wasInOld.value || !here.value?.[0])) throw old.reason
      return [here.value, old.value].flatMap(one => (one?.[0] ? {chosen: JSON.parse(one[0]) ?? {}, rooms: JSON.parse(one[1] ?? '{}') ?? {}} : []))
    })()),
    /** For signing out, from the page. It's emptied, and deleted only if that fails: a deletion can hold up the next login until every other tab has
     *  let go of it, and in WebKit two sets of processes get in each other's way when it's made anew. Each step is tried whatever comes of the
     *  others, and only while it's still `wanted`: after waiting, what's there can be the next login's. */
    forget: async (wanted = () => true) => {
      if (!wanted()) return
      logins++
      const empty = async () => {
        await inTime(making, FORGET_MS / 2).catch(() => {}) // or it would be there with a mark after this
        await act('readwrite', store => { if (wanted()) store.clear() }, {ms: FORGET_MS, login: null})
      }
      const forgetHere = () => empty().catch(async () => {
        if (wanted()) await inTime(new Promise((resolve, reject) => {
          const deleting = indexedDB.deleteDatabase(DATABASE)
          deleting.onsuccess = () => resolve()
          deleting.onerror = () => reject(deleting.error)
        }), FORGET_MS)
      })
      const results = await Promise.allSettled([forgetHere(), dropOld(FORGET_MS)])
      const failed = results.find(({status}) => status === 'rejected')
      if (failed) throw failed.reason
    },
  }
}
