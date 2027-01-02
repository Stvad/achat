// @vitest-environment node
// The login under several achats and service workers, one after the other or at once: public/sw/login.js, and renewals.ts, savedSession.ts
// and soleTab.ts in src/engine. Storage is slow or fails, requests come late, and each can fall asleep or be ended at any moment. Nobody may be
// signed out by that, and nothing may be used that isn't on the device yet.
import {readFileSync} from 'node:fs'
import {stripTypeScriptTypes} from 'node:module'
import {IDBFactory, IDBObjectStore} from 'fake-indexeddb'
import fc from 'fast-check'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {fuzz} from '../src/fuzz.testing.ts'

/** Each achat gets its own copy, with its own browser around it. */
const engineCode = file => {
  const code = stripTypeScriptTypes(readFileSync(file, 'utf8'))
  return `${code.replace(/^import .*$/gm, '').replace(/^export /gm, '')}\nreturn {${[...code.matchAll(/^export const (\w+)/gm)].map(([, one]) => one)}}`
}
const [RENEWALS, SOLE_TAB, SAVED_SESSION] = ['src/engine/renewals.ts', 'src/engine/soleTab.ts', 'src/engine/savedSession.ts'].map(engineCode)
const LOGIN = `${readFileSync('public/sw/login.js', 'utf8')}\nreturn self`
/** Ends all that a case has begun, or it would go on beside the next one. */
const ends = []
const endAll = () => ends.splice(0).forEach(end => end())
const later = ms => new Promise(resolve => setTimeout(resolve, ms))
/** A new one each time: a promise keeps all who wait for it in memory. */
const never = () => new Promise(() => {})

/** As scripts/browser/authServer.mjs, with the rules of matrix.org's login server. */
const loginServer = () => {
  const [access, refresh] = [new Map(), new Map()]
  const issue = () => {
    const n = refresh.size
    access.set(`access-${n}`, {until: Date.now() + 300_000, isUsed: false, isRevoked: false})
    refresh.set(`refresh-${n}`, {access: `access-${n}`, next: null, isRevoked: false})
    return {access_token: `access-${n}`, refresh_token: `refresh-${n}`, expires_in: 300}
  }
  const renew = token => {
    const old = refresh.get(token)
    const next = refresh.get(old.next)
    if (old.isRevoked || (next && (next.next || next.isRevoked || access.get(next.access).isUsed))) return null
    if (next) next.isRevoked = access.get(next.access).isRevoked = true
    const fresh = issue()
    old.next = fresh.refresh_token
    access.get(old.access).isRevoked = true
    return fresh
  }
  const use = token => {
    const one = access.get(token)
    const isActive = one.until > Date.now() && !one.isRevoked
    one.isUsed ||= isActive
    return isActive
  }
  /** In its time, so that a device can know. */
  const hasRunOut = token => access.get(token).until > 0 && access.get(token).until <= Date.now()
  /** Before its time. */
  const expireAll = () => access.forEach(one => { one.until = 0 })
  return {issue, renew, use, hasRunOut, expireAll}
}
/** An account that isn't in use comes first, and nobody may take its login. */
const UNUSED = {account_id: 'w', store_id: 'r', session: {homeserver: 'https://hs.w', credentials: {client_id: 'b', user: {access_token: 'of another', refresh_token: 'of another'}}}}
/** `more` is what the engine saves besides. */
const stored = (tokens, more = 0) => new TextEncoder().encode(JSON.stringify({active_account_id: 'x', more, accounts: [UNUSED, {account_id: 'x', store_id: 's', session: {homeserver: 'https://hs.x', credentials: {client_id: 'c', user: tokens}}}]}))
const tokensIn = bytes => JSON.parse(new TextDecoder().decode(bytes)).accounts.at(-1).session.credentials.user

/** `storageMs`, `thereMs` and `backMs` say how long the next one takes, for `achat` or the `worker`. `fails` whether the storage does. `busy`
 *  what the login server says instead of an answer, as `[status, text]`. With `isApart` the service worker and achat don't see each other's locks,
 *  as on an iPad. */
const device = async ({tokens, before, server, storageMs = () => 0, thereMs = () => 0, backMs = () => 0, fails = () => false, busy = () => null, locks = {hang: false}, isApart = false}) => {
  /** What went to the login server, and what was used before it was on the device. */
  const [renewals, tooSoon, dead, byWorker] = [[], [], [], []]
  endAll()
  const databases = new IDBFactory()
  await new Promise(resolve => {
    const opening = databases.open('achat-session', 1)
    opening.onupgradeneeded = () => {
      const store = opening.result.createObjectStore('session')
      store.put(stored(tokens), 'current')
      if (before) store.put(before, 'before')
    }
    opening.onsuccess = () => resolve(opening.result.close())
  })
  const browserLocks = () => {
    const held = []
    const queue = []
    const letNextIn = () => {
      for (const one of [...queue]) {
        if (held.some(({name, isShared}) => name === one.name && !(isShared && one.isShared))) continue
        queue.splice(queue.indexOf(one), 1)
        one.enter()
      }
    }
    const letGo = lock => {
      if (held.includes(lock)) held.splice(held.indexOf(lock), 1)
      letNextIn()
    }
    return {held, queue, letNextIn, letGo}
  }
  const ofAchat = browserLocks()
  const ofWorker = isApart ? browserLocks() : ofAchat
  const start = who => {
    const {held, queue, letNextIn, letGo} = who === 'worker' ? ofWorker : ofAchat
    const me = {isOver: false, awake: Promise.resolve()}
    /** Whoever was ended hears of nothing any more, and whoever sleeps only once it wakes up. */
    const unlessOver = async work => {
      const done = await work
      await me.awake
      return me.isOver ? never() : done
    }
    const request = (name, ...rest) => new Promise((resolve, reject) => {
      if (locks.hang) return
      const [act, {steal, signal, mode} = {}] = rest.toReversed()
      const isShared = mode === 'shared'
      const enter = () => {
        const lock = {name, me, reject, isShared}
        held.push(lock)
        void me.awake.then(act).then(resolve, reject).finally(() => letGo(lock))
      }
      if (steal) {
        held.filter(lock => lock.name === name).forEach(lock => {
          held.splice(held.indexOf(lock), 1)
          void lock.me.awake.then(() => lock.reject(new DOMException('stolen', 'AbortError')))
        })
        return enter()
      }
      const waiting = {name, me, enter, isShared}
      queue.push(waiting)
      signal?.addEventListener('abort', () => {
        if (queue.includes(waiting)) queue.splice(queue.indexOf(waiting), 1)
        reject(signal.reason)
      })
      letNextIn()
    })
    const browser = {
      navigator: {locks: {request, query: () => unlessOver(later(0).then(() => ({held: held.map(({name, me}) => ({name, clientId: me}))})))}},
      indexedDB: {
        databases: () => unlessOver(later(storageMs(who)).then(() => databases.databases())),
        open: (...given) => {
          const opening = {}
          void unlessOver(later(storageMs(who))).then(() => {
            if (fails(who)) return opening.onerror?.(Object.assign(opening, {error: new Error('It failed.')}))
            const real = databases.open(...given)
            real.onsuccess = async () => {
              opening.result = real.result
              await me.awake
              if (!me.isOver) opening.onsuccess()
            }
          })
          return opening
        },
      },
      fetch: async (input, {body, signal = input.signal} = {}) => {
        if (me.isOver) return never()
        if (String(input).endsWith('/auth_metadata')) return unlessOver(Response.json({token_endpoint: 'https://auth.x/token'}))
        await me.awake
        if (input.url?.startsWith('https://hs.x/')) return unlessOver(new Response(null, {status: await use(input.headers.get('authorization').slice(7)) ? 200 : 401}))
        const token = new URLSearchParams(body ?? await input.text()).get('refresh_token')
        renewals.push(token)
        if (who === 'worker') byWorker.push(token)
        const no = busy(token)
        if (no) return unlessOver(new Response(no[1], {status: no[0]}))
        // The server gets it, whatever became of who sent it.
        const answer = later(thereMs(who)).then(() => server.renew(token)).then(async fresh => {
          await later(backMs(who))
          return fresh ? Response.json(fresh) : Response.json({error: 'invalid_grant'}, {status: 400})
        })
        return unlessOver(Promise.race([answer, new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason)))]))
      },
      // Of the real ones, `timeout` goes by the real time, and Node never lets go of what `any` gives out.
      AbortSignal: {any: signals => {
        const either = new AbortController()
        for (const signal of signals) {
          const end = () => either.abort(signal.reason)
          if (signal.aborted) end()
          else signal.addEventListener('abort', end)
        }
        return either.signal
      }, timeout: ms => {
        const ending = new AbortController()
        setTimeout(() => ending.abort(new DOMException('late', 'TimeoutError')), ms)
        return ending.signal
      }},
      console: {warn: () => {}},
      // Whoever sleeps does nothing. What was due meanwhile comes once it wakes up.
      setTimeout: (act, ms, ...given) => setTimeout(() => void me.awake.then(() => { if (!me.isOver) act(...given) }), ms),
    }
    const load = code => new Function('self', ...Object.keys(browser), code)({}, ...Object.values(browser))
    const end = () => {
      me.isOver = true
      queue.filter(one => one.me === me).forEach(one => queue.splice(queue.indexOf(one), 1))
      held.filter(one => one.me === me).forEach(letGo)
    }
    ends.push(end)
    return {load, end, unlessOver, fetch: browser.fetch, me, locks: browser.navigator.locks, timeout: browser.AbortSignal.timeout}
  }

  /** achat with its engine. `state` is 'signed out', or 'works'. From then on it asks the server every now and then, and saves something of its
   *  own. `isOlder` is one from before there was one keeper of the login. */
  const openAchat = ({isOlder = false} = {}) => {
    const {load, end, fetch, me, unlessOver, locks, timeout} = start('achat')
    let [wake, naps] = [null, 0]
    const achat = {end, isOver: () => me.isOver, isOlder, state: undefined, sleep: () => {
      naps++
      if (!wake) me.awake = new Promise(resolve => { wake = resolve })
    }, wake: () => {
      wake?.()
      wake = null
    }}
    /** As it was live before this: it asks the server itself, tries the one before once the newest is refused, and saves over whatever is there. But
     *  not once another achat has its place: it asks for that right before (`isMine`, in its savedSession.ts since 26 December 2026). */
    const older = async (tokens, isMine) => {
      const ask = refresh => fetch(new Request('https://auth.x/token', {method: 'POST', body: new URLSearchParams({grant_type: 'refresh_token', refresh_token: refresh})})).catch(() => null)
      const before = await beforeOnDisk()
      for (const refresh of [tokens.refresh_token, ...(before?.of === tokens.refresh_token ? [before.refresh_token] : [])]) {
        const answer = await ask(refresh)
        if (answer?.ok) {
          const fresh = await answer.json()
          if (!await unlessOver(isMine())) return null
          await unlessOver(putOnDisk(fresh, undefined, {refresh_token: refresh}))
          return fresh
        }
        if (answer?.status !== 400) return null
      }
      return 'refused'
    }
    void (async () => {
      const {replaceWorker, sayThatItKeeps} = load(SOLE_TAB)
      if (!isOlder) await sayThatItKeeps()
      const isMine = await replaceWorker(achat.end)
      if (isOlder) await locks.request('achat-login', {signal: timeout(3000)}, async () => {}).catch(() => {})
      const session = load(SAVED_SESSION).createSavedSession(isMine)
      const renew = load(RENEWALS).renewFromDevice(fetch, load(LOGIN).keepLogin, Promise.resolve(session))
      let [tokens, saves] = [tokensIn(await session.load()), 0]
      achat.has = tokens
      const save = () => { if (!isOlder) void session.save(stored(tokens, ++saves)).catch(() => {}) }
      save() // as the real one does, whatever it has by then
      while (!me.isOver) {
        const {ok} = await fetch(new Request('https://hs.x/sync', {headers: {authorization: `Bearer ${tokens.access_token}`}}))
        if (me.isOver) return
        if (ok) {
          achat.state = 'works'
          await unlessOver(later(100_000))
          save()
          continue
        }
        const before = naps
        const fresh = isOlder ? await older(tokens, isMine) : await renew(new Request('https://auth.x/token', {method: 'POST', body: new URLSearchParams({grant_type: 'refresh_token', refresh_token: tokens.refresh_token})}))
          .then(answer => (answer.ok ? answer.json() : 'refused'), () => null)
        if (fresh === 'refused') return void (achat.state = 'signed out')
        if (fresh) {
          if (before === naps && server.hasRunOut?.(fresh.access_token)) dead.push(fresh.access_token)
          achat.has = tokens = {...tokens, ...fresh}
          save()
        } else await unlessOver(later(1000))
      }
    })()
    return achat
  }
  /** `hasRead` if it could ask the homeserver, `hasRenewed` if it was given another login for that, and `hasTriedAll` if none of those worked.
   *  `besideEngine` if it may go on beside one, as after an open achat hasn't got a key itself (`openText` in public/sw.js). */
  const wakeWorker = ({besideEngine = true} = {}) => {
    const {load, end, unlessOver} = start('worker')
    const {borrowLogin, renewLogin} = load(LOGIN)
    const worker = {end, hasRead: false, hasRenewed: false, hasTriedAll: false, why: undefined}
    void (async () => {
      let login = await borrowLogin({besideEngine})
      for (let tries = 0; !login.why && !await unlessOver(use(login.token)); tries++) { // as in public/sw/fetchKey.js
        if (tries === 2) return void (worker.hasTriedAll = true)
        login = await renewLogin(login)
        worker.hasRenewed ||= !!login.isRenewed
      }
      Object.assign(worker, {hasRead: !login.why, why: login.why})
    })().catch(() => {}) // it ran out of time
    return worker
  }
  const tokensOnDisk = () => new Promise(resolve => {
    const opening = databases.open('achat-session', 1)
    opening.onsuccess = () => {
      const reading = opening.result.transaction('session').objectStore('session').get('current')
      reading.onsuccess = () => {
        opening.result.close()
        resolve(tokensIn(reading.result))
      }
    }
  })
  const beforeOnDisk = () => new Promise(resolve => {
    const opening = databases.open('achat-session', 1)
    opening.onsuccess = () => {
      const reading = opening.result.transaction('session').objectStore('session').getAll('before')
      reading.onsuccess = () => {
        opening.result.close()
        resolve(reading.result[0])
      }
    }
  })
  /** Without `over`, whatever is there, as an older achat does. */
  const putOnDisk = (login, over, before = over, at = Date.now()) => new Promise(resolve => {
    const opening = databases.open('achat-session', 1)
    opening.onsuccess = () => {
      const writing = opening.result.transaction('session', 'readwrite')
      const store = writing.objectStore('session')
      store.get('current').onsuccess = ({target: {result}}) => {
        if (over && tokensIn(result).refresh_token !== over.refresh_token) return
        if (!before) return void store.put(stored(login), 'current')
        store.put(stored(login), 'current')
        store.put({of: login.refresh_token, refresh_token: before.refresh_token, ...(over && {at, lasts: 300_000})}, 'before')
      }
      writing.oncomplete = () => resolve(opening.result.close())
    }
  })
  const numberOf = token => Number(token.split('-')[1])
  /** Asks the homeserver. The server's tokens have numbers, and what's on the device never goes back. */
  const use = async token => {
    if (numberOf((await tokensOnDisk()).access_token) < numberOf(token)) tooSoon.push(token)
    return server.use(token)
  }
  const renewNow = login => {
    const renewing = start('worker').load(LOGIN).renewLogin(login)
    return pass(20_000).then(() => renewing)
  }
  return {beforeOnDisk, byWorker, openAchat, renewNow, wakeWorker, putOnDisk, tokensOnDisk, renewals, tooSoon, dead, onDisk: async () => (await tokensOnDisk()).refresh_token}
}

const settle = async () => { for (let i = 0; i < 6; i++) await new Promise(resolve => setImmediate(resolve)) }
/** The storage and `Response` go by the real event loop, so that has to turn between two steps of the time. */
const pass = async ms => {
  let isOver = false
  setTimeout(() => { isOver = true }, ms)
  await settle()
  while (!isOver) {
    await vi.advanceTimersToNextTimerAsync()
    await settle()
  }
}
beforeEach(() => void vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout', 'Date']}))
afterEach(() => {
  endAll()
  vi.useRealTimers()
  vi.restoreAllMocks()
})

/** As this achat leaves it: the newest, with the one before beside it. */
const renewedOnce = server => {
  const first = server.issue()
  const tokens = server.renew(first.refresh_token)
  server.use(tokens.access_token)
  return {tokens, before: {of: tokens.refresh_token, refresh_token: first.refresh_token, at: Date.now(), lasts: 300_000}}
}
/** A renewal that came late has ended the newest login, and the one before works again. */
const endedLate = () => {
  const server = loginServer()
  const first = server.issue()
  const tokens = server.renew(first.refresh_token)
  server.renew(first.refresh_token)
  return {server, tokens, before: {of: tokens.refresh_token, refresh_token: first.refresh_token, at: Date.now(), lasts: 300_000}}
}

it('has the service worker leave alone what an older achat has renewed: that can be open where nobody sees its locks', async () => {
  const server = loginServer()
  const {tokens, before: {of, refresh_token}} = renewedOnce(server)
  const {wakeWorker, openAchat, renewals, onDisk} = await device({tokens, before: {of, refresh_token}, server})
  server.expireAll()
  const worker = wakeWorker()
  await pass(20_000)
  expect([worker.hasRead, worker.why, renewals, await onDisk()]).toEqual([false, 'achat first', [], tokens.refresh_token])
  // Once this achat has renewed it, the service worker may, too.
  const achat = openAchat()
  await pass(5000)
  expect(achat.state).toBe('works')
  achat.end()
  server.expireAll()
  const next = wakeWorker()
  await pass(20_000)
  expect([next.hasRead, next.hasRenewed]).toEqual([true, true])
})

it('works after achat was closed at any moment of getting on with the one before', async () => {
  for (let ms = 0; ms < 60; ms += 2) {
    const {server, ...login} = endedLate()
    const {openAchat} = await device({...login, server, storageMs: () => 10, backMs: () => 5})
    const closed = openAchat()
    await pass(ms)
    closed.end()
    const achat = openAchat()
    await pass(5000)
    if (closed.state !== 'works') expect(achat.state, `closed after ${ms} ms`).toBe('works')
  }
})

/** The storage works, but not for reading the login from before, whenever it `fails`. */
const breakBefore = fails => {
  const get = IDBObjectStore.prototype.get
  return vi.spyOn(IDBObjectStore.prototype, 'get').mockImplementation(function (key) {
    if (key !== 'before' || !fails()) return get.call(this, key)
    const request = {error: new Error('It failed.')}
    setImmediate(() => request.onerror({preventDefault: () => {}, stopPropagation: () => {}}))
    return request
  })
}
it('counts nobody as signed out while the login from before can’t be read, and goes on with that once it can', async () => {
  const {server, ...login} = endedLate()
  const {openAchat, wakeWorker, renewals} = await device({...login, server})
  const broken = breakBefore(() => true)
  try {
    const worker = wakeWorker()
    const achat = openAchat()
    await pass(30_000)
    expect([worker.hasRead, achat.state]).toEqual([false, undefined])
    expect(new Set(renewals), 'only the newest was tried').toEqual(new Set([login.tokens.refresh_token]))
    broken.mockRestore()
    await pass(30_000)
    expect(achat.state).toBe('works')
  } finally {
    broken.mockRestore()
  }
})

it('the worker leaves the login alone while achat is open, unless it’s asked to go on beside it', async () => {
  const server = loginServer()
  const tokens = server.issue()
  const asked = []
  const {openAchat, wakeWorker, byWorker} = await device({tokens, server: {...server, use: token => {
    asked.push(token)
    return server.use(token)
  }}})
  const achat = openAchat()
  await pass(1000)
  expect(achat.state).toBe('works')
  asked.length = 0
  const worker = wakeWorker({besideEngine: false})
  await pass(20_000)
  expect([worker.hasRead, worker.hasRenewed, byWorker.length, !!worker.why]).toEqual([false, false, 0, true])
  const beside = wakeWorker()
  await pass(20_000)
  expect(beside.hasRead).toBe(true)
})

it('works after the renewal of an achat that was closed has ended the next one’s login', async () => {
  const server = loginServer()
  const tokens = server.issue()
  let [there, opened] = [5000, null]
  const {openAchat} = await device({tokens, thereMs: () => there, server: {...server, use: token => {
    if (token === tokens.access_token) return false
    if (!opened) return server.use(token)
    opened.end() // it has saved its new login, and never uses it
    opened = null
    return false
  }}})
  const first = openAchat()
  await pass(100)
  first.end()
  there = 0
  opened = openAchat()
  await pass(6000)
  expect(opened).toBeNull()
  const third = openAchat()
  await pass(1000)
  expect(third.state).toBe('works')
})

/** One after the other, and then no time at all. */
const inOrder = (...all) => () => all.shift() ?? 0

it('leaves a login alone that an achat from before saved last, because that couldn’t save itself from a renewal that comes late', async () => {
  const server = loginServer()
  const {tokens, before} = renewedOnce(server)
  for (const left of [undefined, {...before, of: 'an earlier one'}]) {
    const {wakeWorker, openAchat, renewals} = await device({tokens, before: left, server})
    await pass(300_000)
    wakeWorker()
    await pass(9000)
    expect(renewals).toEqual([])
    if (!left) continue
    // This achat renews it itself, and from then on the service worker can.
    openAchat()
    await pass(1000)
    expect(renewals).toHaveLength(1)
  }
})

describe('beside an achat that sleeps', () => {
  const asleep = async (more = {}) => {
    const server = loginServer()
    const all = await device({...renewedOnce(server), server, ...more})
    const achat = all.openAchat()
    await pass(1000)
    achat.sleep()
    await pass(600_000)
    return {...all, server, achat}
  }

  it('the service worker renews the login, as often as it has to, and achat goes on with the newest without asking the server', async () => {
    const {achat, wakeWorker, renewals, onDisk} = await asleep()
    for (let i = 1; i <= 3; i++) {
      const worker = wakeWorker()
      await pass(1000)
      expect([worker.hasRead, worker.hasRenewed, renewals.length]).toEqual([true, true, i])
      const again = wakeWorker()
      await pass(1000)
      expect([again.hasRead, again.hasRenewed, renewals.length], 'the same is good for the next').toEqual([true, false, i])
      if (i < 3) await pass(300_000)
    }
    const newest = await onDisk()
    achat.wake()
    await pass(105_000)
    expect([achat.state, renewals.length, await onDisk()]).toEqual(['works', 3, newest])
  })

  it('the service worker’s renewal has run out, too, when achat wakes up: it gets one that works, in one go', async () => {
    const {achat, wakeWorker, renewals, dead} = await asleep()
    for (let i = 1; i <= 4; i++) {
      wakeWorker()
      await pass(7_200_000)
      const sofar = renewals.length
      achat.wake()
      await pass(105_000)
      expect([achat.state, renewals.length - sofar, dead], `time ${i}`).toEqual(['works', 1, []])
      achat.sleep()
      await pass(600_000)
    }
  })

  it('the service worker’s renewal is about to run out when achat wakes up: the engine would take that for a failure, so it gets a newer one', async () => {
    const {achat, wakeWorker, renewals, dead} = await asleep()
    wakeWorker()
    await pass(290_000) // it lasts 300 seconds
    const sofar = renewals.length
    achat.wake()
    await pass(5000)
    expect([achat.state, renewals.length - sofar, dead]).toEqual(['works', 1, []])
  })

  it('also if the clock was ahead when that was renewed, and has been set right since', async () => {
    const {achat, server, tokensOnDisk, putOnDisk, dead} = await asleep()
    const before = await tokensOnDisk()
    await putOnDisk(server.renew(before.refresh_token), before, before, Date.now() + 86_400_000)
    await pass(7_200_000)
    achat.wake()
    await pass(105_000)
    expect([achat.state, dead]).toEqual(['works', []])
  })

  // The four ways in which a login was lost when each of the two had one of its own (Stvad/achat#781), and the limit from before.
  it('the storage doesn’t answer when achat wakes up: it waits for that, and doesn’t go on with its own', async () => {
    let isBroken = false
    const {achat, wakeWorker, tooSoon, renewals} = await asleep({fails: who => who === 'achat' && isBroken})
    wakeWorker()
    await pass(1000)
    isBroken = true
    achat.wake()
    await pass(60_000)
    expect([achat.state, renewals.length]).toEqual(['works', 1])
    isBroken = false
    await pass(120_000)
    expect([achat.state, tooSoon, renewals.length]).toEqual(['works', [], 1])
  })

  it('achat saves something of its own when it wakes up, with the older login that it still has: the newer one stays', async () => {
    const {achat, wakeWorker, onDisk} = await asleep()
    wakeWorker()
    await pass(1000)
    const newest = await onDisk()
    achat.wake() // what was due first is saving
    await pass(20)
    expect(await onDisk()).toBe(newest)
    await pass(105_000)
    expect(achat.state).toBe('works')
  })

  it('achat falls asleep while it renews the login: the service worker takes over, and whoever comes second goes by the first', async () => {
    for (const [there, back] of [[0, 60_000], [2000, 0], [60_000, 0]]) {
      const server = loginServer()
      let isFirst = true
      const once = ms => who => (who === 'achat' && isFirst ? ms : 0)
      const {openAchat, wakeWorker, tooSoon} = await device({...renewedOnce(server), server, thereMs: once(there), backMs: once(back)})
      await pass(300_000)
      const achat = openAchat()
      await pass(500)
      isFirst = false
      achat.sleep()
      const worker = wakeWorker()
      await pass(15_000)
      expect(worker.hasRead, JSON.stringify({there, back})).toBe(true)
      achat.wake()
      await pass(100_000)
      wakeWorker()
      await pass(300_000)
      expect([achat.state, tooSoon]).toEqual(['works', []])
    }
  })

  it('the service worker is ended when it has saved a login and not used it: achat finds it, also if it opens anew', async () => {
    for (const isClosed of [false, true]) {
      const {achat, server, tokensOnDisk, putOnDisk, openAchat, renewals} = await asleep()
      const before = await tokensOnDisk()
      await putOnDisk(server.renew(before.refresh_token), before)
      if (isClosed) achat.end()
      else achat.wake()
      const now = isClosed ? openAchat() : achat
      await pass(105_000)
      expect([now.state, renewals]).toEqual(['works', []])
    }
  })
})

it('uses no login that isn’t on the device, however long saving takes, and loses none if achat is closed then', async () => {
  for (const [ms, isForGood] of [[2500, true], [4000, false], [12_000, false], [40_000, false], [100_000, false]]) {
    const server = loginServer()
    let [isSlow, wasSlow] = [false, false]
    const {openAchat, tooSoon} = await device({...renewedOnce(server), storageMs: () => (isSlow ? ms : 0), server: {...server, renew: token => {
      if (!wasSlow || isForGood) isSlow = wasSlow = true
      return server.renew(token)
    }}})
    await pass(300_000)
    const closed = openAchat()
    await pass(ms + 5000)
    closed.end()
    isSlow = isForGood
    const achat = openAchat()
    await pass(60_000)
    expect([achat.state, tooSoon], `${ms} ms`).toEqual(['works', []])
  }
})

it.each([[502, ''], [429, '{}'], [400, '{'], [400, '{"error":"invalid_client"}'], [502, '{"error":"invalid_grant"}']])('counts nobody as signed out when the login server says %i with “%s”, for the newest or the one before', async (status, text) => {
  for (const isOnlyBefore of [false, true]) {
    const {server, ...login} = endedLate()
    let isBusy = true
    const {openAchat, wakeWorker} = await device({...login, server, busy: token => (isBusy && (!isOnlyBefore || token !== login.tokens.refresh_token) ? [status, text] : null)})
    const achat = openAchat()
    const worker = wakeWorker()
    await pass(30_000)
    expect([achat.state, worker.hasRead]).toEqual([undefined, false])
    isBusy = false
    await pass(30_000)
    expect(achat.state).toBe('works')
  }
})

it('gives nobody the login of somebody else who has signed in since, though the engine counts its accounts from one again', async () => {
  const server = loginServer()
  const [mine, theirs] = ['me', 'you'].map(who => ({...server.issue(), user_id: who, device_id: `${who}'s`}))
  const {openAchat, putOnDisk, renewals, onDisk} = await device({tokens: mine, server})
  const achat = openAchat()
  await pass(1000)
  await putOnDisk(theirs)
  await pass(400_000) // it saves something, and wants a newer login
  expect([renewals, await onDisk(), achat.has.refresh_token]).toEqual([[], theirs.refresh_token, mine.refresh_token])
})

it('waits for no lock for ever, or the engine would wait with it until achat is loaded again', async () => {
  const server = loginServer()
  const locks = {hang: false}
  const {openAchat} = await device({...renewedOnce(server), server, locks})
  const achat = openAchat()
  await pass(1000)
  locks.hang = true
  await pass(400_000)
  expect(achat.state).toBe('works')
  locks.hang = false
  achat.state = undefined
  await pass(60_000)
  expect(achat.state).toBe('works')
})

it('asks the server once for each login, however many need a newer one at the same time', async () => {
  const server = loginServer()
  const {openAchat, wakeWorker, renewals} = await device({...renewedOnce(server), server, thereMs: () => 1500, backMs: () => 1500})
  const achat = openAchat()
  await pass(1000)
  await pass(300_000)
  const workers = [wakeWorker(), wakeWorker(), wakeWorker()]
  await pass(100_000)
  expect([achat.state, renewals.length, ...workers.map(({hasRead}) => hasRead)]).toEqual(['works', 1, true, true, true])
})

describe('an achat from before there was one keeper of the login', () => {
  it('is left alone by the service worker, and renews its login itself', async () => {
    const server = loginServer()
    const {openAchat, wakeWorker, renewals} = await device({...renewedOnce(server), server})
    const achat = openAchat({isOlder: true})
    await pass(1000)
    const soon = wakeWorker()
    achat.sleep()
    await pass(300_000)
    const later = wakeWorker()
    await pass(10_000)
    expect([soon, later].map(({hasRead, why}) => ({hasRead, why}))).toEqual(Array(2).fill({hasRead: false, why: 'achat is open'}))
    achat.wake()
    await pass(105_000)
    expect([achat.state, renewals.length]).toEqual(['works', 1])
  })

  it('is left alone, too, when it has taken the place of this one, which sleeps', async () => {
    for (const wakes of [false, true]) {
      const server = loginServer()
      const {openAchat, wakeWorker, renewals, renewNow, onDisk} = await device({...renewedOnce(server), server})
      const sleeping = openAchat()
      await pass(1000)
      sleeping.sleep()
      const achat = openAchat({isOlder: true})
      await pass(1000)
      expect(achat.state).toBe('works')
      const before = renewals.length
      await pass(50_000)
      server.expireAll()
      if (wakes) sleeping.wake()
      const worker = wakeWorker()
      await pass(20_000)
      const {why} = await renewNow({account: 'x', refresh: await onDisk()}) // as if it had opened just after the login was borrowed
      expect([worker.why, why, renewals.length - before], 'nobody else renews it').toEqual(['achat is open', 'achat is open', 0])
      await pass(400_000)
      expect(achat.state).toBe('works')
    }
  })

  it('opens while the service worker renews the login, and doesn’t wait: the new one isn’t used', async () => {
    const server = loginServer()
    // The service worker's answer takes four seconds. That achat waits for three, and then its own request takes two.
    const {openAchat, wakeWorker} = await device({...renewedOnce(server), server, thereMs: inOrder(0, 2000), backMs: inOrder(4000)})
    await pass(300_000)
    const worker = wakeWorker()
    await pass(100)
    const achat = openAchat({isOlder: true})
    await pass(15_000)
    expect([achat.state, worker.why]).toEqual(['works', 'achat is open'])
  })

  it('leaves the next one’s login alone when it wakes up in the middle of a renewal, and another has its place', async () => {
    const server = loginServer()
    const {openAchat, onDisk} = await device({...renewedOnce(server), server, backMs: inOrder(5000)})
    const first = openAchat({isOlder: true})
    await pass(1000)
    server.expireAll()
    await pass(100_000) // it has asked for a new one, and the answer is on its way
    first.sleep()
    await pass(10_000)
    const second = openAchat({isOlder: true})
    await pass(1000)
    const its = await onDisk()
    first.wake()
    await pass(1000)
    expect([first.isOver(), second.state, await onDisk()]).toEqual([true, 'works', its])
    second.end()
    const next = openAchat()
    await pass(5000)
    expect(next.state).toBe('works')
  })

  it('and this one can follow each other in any order', async () => {
    const server = loginServer()
    const {openAchat, wakeWorker} = await device({...renewedOnce(server), server})
    for (const isOlder of [true, false, true, true, false]) {
      const achat = openAchat({isOlder})
      await pass(305_000)
      expect(achat.state).toBe('works')
      achat.end()
      await pass(300_000)
      wakeWorker()
      await pass(1000)
    }
  })
})

const mostly = (usual, often, rare) => fc.oneof({weight: 4, arbitrary: fc.nat(usual)}, {weight: often, arbitrary: fc.nat(rare)})
const times = arbitrary => fc.infiniteStream(arbitrary).map(stream => () => stream.next().value)
/** Often about as long as somebody waits before taking over, because what comes just after that is where a login could be lost. */
const delays = usual => times(fc.oneof({weight: 6, arbitrary: fc.nat(usual)}, {weight: 1, arbitrary: fc.integer({min: 7000, max: 11_000})}, {weight: 1, arbitrary: fc.nat(25_000)}))
const steps = fc.array(fc.record({
  does: fc.constantFrom('push', 'push', 'push', 'sleep', 'sleep', 'wake', 'open', 'open', 'close', 'expire', 'run out', 'run out', 'stop', 'renewed', 'renewed and ended', 'older'), ms: fc.oneof(fc.nat(200), fc.nat(4000), fc.nat(14_000)),
}), {minLength: 1, maxLength: 16})
fuzz('nobody is signed out, and nothing is used before it’s on the device, whoever sleeps, ends or fails when', 30, fc.asyncProperty(
  times(mostly(40, 1, 5000)), delays(200), delays(200), times(fc.nat(9).map(one => !one)), times(fc.nat(3).map(one => !one)), times(fc.nat(9).map(one => (one ? null : [502, '']))), steps, async (storageMs, thereMs, backMs, fails, beforeFails, busy, steps) => {
    let isCalm = false
    const unlessCalm = (trouble, usual) => () => (isCalm ? usual : trouble())
    const broken = breakBefore(unlessCalm(beforeFails, false))
    try {
      const server = loginServer()
      const {openAchat, wakeWorker, tooSoon, tokensOnDisk, putOnDisk, dead} = await device({...renewedOnce(server), server,
        storageMs: unlessCalm(storageMs, 0), thereMs: unlessCalm(thereMs, 0), backMs: unlessCalm(backMs, 0), fails: unlessCalm(fails, false), busy: unlessCalm(busy, null)})
      const workers = []
      const sleeping = []
      let achat
      const check = () => {
        expect(achat?.state).not.toBe('signed out')
        expect(tooSoon).toEqual([])
        expect(dead, 'handed over although it has run out').toEqual([])
      }
      for (const {does, ms} of steps) {
        if (does === 'push') workers.push(wakeWorker())
        else if (does === 'stop') workers.at(-1)?.end()
        else if (does === 'renewed' || does === 'renewed and ended') { // by a service worker that's ended after saving, before it uses that
          const now = await tokensOnDisk()
          if (achat?.isOlder) continue // it would leave that alone
          const next = server.renew(now.refresh_token)
          if (next) await putOnDisk(next, now)
          if (next && does === 'renewed and ended') server.renew(now.refresh_token) // one that was given up before gets to the server only now
        }
        else if (does === 'expire') await pass(300_000)
        else if (does === 'run out') server.expireAll()
        else if (does === 'open') achat ??= openAchat()
        else if (does === 'older') { // it takes the place of the one that's there, which may sleep
          // Not while a renewal of somebody else is on its way: that's the one case in which it can still be signed out (decision 25).
          workers.forEach(({end}) => end())
          await pass(60_000)
          sleeping.push(achat)
          achat = openAchat({isOlder: true})
          await pass(5000)
        } else if (does === 'wake') [achat, ...sleeping].forEach(one => one?.wake())
        else if (does === 'close') {
          achat?.end()
          achat = undefined
        } else achat?.[does]()
        await pass(ms)
        check()
      }
      achat?.wake()
      await pass(60_000)
      check()
      achat?.end()
      achat = openAchat()
      await pass(30_000)
      isCalm = true
      await pass(60_000)
      check()
      expect(achat.state, 'a minute after the trouble is over').toBe('works')
    } finally {
      broken.mockRestore()
    }
  },
))

fuzz('an older achat that has taken the place of a sleeping one is never signed out, whatever comes', 40, fc.asyncProperty(
  times(mostly(40, 1, 2000)), times(mostly(200, 1, 6000)), times(mostly(200, 1, 6000)), fc.nat(3000),
  fc.array(fc.record({does: fc.constantFrom('push', 'push', 'run out', 'wake', 'expire', 'stop'), ms: fc.oneof(fc.nat(200), fc.nat(14_000), fc.nat(90_000))}), {minLength: 2, maxLength: 10}),
  async (storageMs, thereMs, backMs, sleepsAfter, steps) => {
    const server = loginServer()
    const {openAchat, wakeWorker} = await device({...renewedOnce(server), server, storageMs, thereMs, backMs})
    const sleeping = openAchat()
    await pass(sleepsAfter)
    sleeping.sleep()
    await pass(30_000) // whatever it had asked the server is over
    const achat = openAchat({isOlder: true})
    await pass(20_000)
    const workers = []
    for (const {does, ms} of steps) {
      if (does === 'push') workers.push(wakeWorker())
      else if (does === 'stop') workers.at(-1)?.end()
      else if (does === 'run out') server.expireAll()
      else if (does === 'expire') await pass(300_000)
      else sleeping.wake()
      await pass(ms)
      expect(achat.state).not.toBe('signed out')
    }
    await pass(200_000)
    expect(achat.state).toBe('works')
  },
))

describe('where the service worker sees no locks of achat, as on an iPad', () => {
  const pushes = ['push', 'push', 'push', 'push', 'stop']
  const doing = (...all) => fc.array(fc.record({does: fc.constantFrom(...pushes, ...all), ms: fc.oneof(fc.nat(200), fc.nat(4000), fc.nat(14_000), fc.nat(120_000))}), {minLength: 1, maxLength: 16})

  // Each takes the login that the other has saved, and that the server has ended for its own.
  it.each([[0, 0, 0], [50, 50, 0], [100, 300, 5]])('one push may give up if both renew in the same moment again and again, but achat works, and so does the next push: %i, %i and %i ms', async (thereMs, backMs, storageMs) => {
    const server = loginServer()
    const {openAchat, wakeWorker, tooSoon} = await device({...renewedOnce(server), server, isApart: true, thereMs: () => thereMs, backMs: () => backMs, storageMs: () => storageMs})
    server.expireAll()
    const [achat, worker] = [openAchat(), wakeWorker()]
    await pass(20_000)
    expect([achat.state, worker.hasRead || worker.hasTriedAll, tooSoon]).toEqual(['works', true, []])
    server.expireAll()
    const next = wakeWorker()
    await pass(20_000)
    expect([next.hasRead, achat.state]).toEqual([true, 'works'])
  })

  fuzz('both renew at once, and nobody is signed out or uses what isn’t on the device', 15, fc.asyncProperty(
    times(mostly(40, 1, 5000)), delays(200), delays(200), times(fc.nat(9).map(one => !one)), times(fc.nat(9).map(one => (one ? null : [502, '']))), doing('sleep', 'wake', 'reopen', 'run out', 'run out', 'expire', 'late'),
    async (storageMs, thereMs, backMs, fails, busy, steps) => {
      let isCalm = false
      const unlessCalm = (trouble, usual) => () => (isCalm ? usual : trouble())
      const server = loginServer()
      const {openAchat, wakeWorker, tooSoon, dead, beforeOnDisk} = await device({...renewedOnce(server), server, isApart: true,
        storageMs: unlessCalm(storageMs, 0), thereMs: unlessCalm(thereMs, 0), backMs: unlessCalm(backMs, 0), fails: unlessCalm(fails, false), busy: unlessCalm(busy, null)})
      let achat = openAchat()
      const workers = []
      const check = () => expect([achat.state === 'signed out', tooSoon, dead]).toEqual([false, [], []])
      for (const {does, ms} of steps) {
        if (does === 'push') workers.push(wakeWorker())
        else if (does === 'stop') workers.at(-1)?.end()
        else if (does === 'late') server.renew((await beforeOnDisk()).refresh_token) // one that was given up gets to the server only now
        else if (does === 'run out') server.expireAll()
        else if (does === 'expire') await pass(300_000)
        else if (does === 'reopen') {
          achat.end()
          achat = openAchat()
        } else achat[does]()
        await pass(ms)
        check()
      }
      achat.wake()
      await pass(60_000)
      isCalm = true
      achat.state = undefined
      await pass(160_000)
      check()
      expect(achat.state).toBe('works')
      const push = async () => {
        server.expireAll()
        const worker = wakeWorker()
        await pass(20_000)
        return worker
      }
      let last = await push()
      // achat can have renewed it in the same moment each time. Then this one push gives up, and the next one works.
      if (last.hasTriedAll) {
        expect(achat.state).toBe('works')
        last = await push()
      }
      expect([last.hasRead, last.why], 'the service worker isn’t stuck').toEqual([true, undefined])
    },
  ))

  fuzz('it never renews what an older achat has renewed, and does again after this one has', 10, fc.asyncProperty(
    times(mostly(40, 1, 2000)), times(mostly(200, 1, 6000)), times(mostly(200, 1, 6000)), doing('sleep', 'wake', 'run out', 'run out', 'expire'), async (storageMs, thereMs, backMs, steps) => {
      let isCalm = false
      const server = loginServer()
      const {openAchat, wakeWorker, byWorker} = await device({...renewedOnce(server), server, isApart: true,
        storageMs: () => (isCalm ? 0 : storageMs()), thereMs: () => (isCalm ? 0 : thereMs()), backMs: () => (isCalm ? 0 : backMs())})
      const older = openAchat({isOlder: true})
      await pass(450_000) // until it has renewed the login: before that it can be signed out (decision 25)
      const workers = []
      for (const {does, ms} of steps) {
        if (does === 'push') workers.push(wakeWorker())
        else if (does === 'stop') workers.at(-1)?.end()
        else if (does === 'run out') server.expireAll()
        else if (does === 'expire') await pass(300_000)
        else older[does]()
        await pass(ms)
        expect([older.state, byWorker]).toEqual(['works', []])
      }
      older.wake()
      await pass(200_000)
      expect(older.state).toBe('works')
      older.end()
      const achat = openAchat()
      await pass(450_000)
      expect(achat.state).toBe('works')
      isCalm = true
      server.expireAll()
      const last = wakeWorker()
      await pass(20_000)
      expect([last.hasRead, last.why], 'the service worker isn’t stuck').toEqual([true, undefined])
    },
  ))
})

const NEXT = {'somebody else signs in': {user_id: 'you', device_id: 'yours'}, 'somebody else has the same device’s name': {user_id: 'you', device_id: 'mine'}, 'the same person signs in again': {user_id: 'me', device_id: 'another'},
  'the engine has signed out': {user_id: 'me', device_id: 'mine', access_token: '', refresh_token: undefined}}
it.each(Object.keys(NEXT).flatMap(next => [['takes', next], ['refuses', next]]))('gives no other login if the server %s the old one and %s during the renewal', async (answer, next) => {
  const server = loginServer()
  const login = renewedOnce(server)
  const mine = {...login.tokens, user_id: 'me', device_id: 'mine'}
  const {renewNow, putOnDisk} = await device({tokens: mine, before: login.before, thereMs: () => 2000, server: {...server, renew: token => (answer === 'refuses' ? null : server.renew(token))}})
  const asked = renewNow({account: 'x', userId: 'me', deviceId: 'mine', refresh: mine.refresh_token})
  setTimeout(() => void putOnDisk({...server.issue(), ...NEXT[next]}), 1000) // the engine counts its accounts from one again
  expect(await asked).toEqual({why: 'signed out'})
})

it('works after renewals that came late have ended the login twice in a row', async () => {
  const {server, ...login} = endedLate()
  let closed
  const {openAchat} = await device({...login, server: {...server, use: token => {
    if (!closed || token === login.tokens.access_token) return server.use(token)
    closed.end() // it has saved its new login, and never uses it
    closed = undefined
    return false
  }}})
  closed = openAchat()
  await pass(1000)
  expect(closed).toBeUndefined()
  expect(server.renew(login.before.refresh_token)).toBeTruthy()
  const achat = openAchat()
  await pass(5000)
  expect(achat.state).toBe('works')
})

it('works where nobody sees the other’s lock, and a request is refused only because the other was quicker', async () => {
  const server = loginServer()
  let isFirst = true
  const {openAchat, wakeWorker, renewals} = await device({...renewedOnce(server), server, isApart: true, thereMs: who => {
    if (who !== 'achat' || !isFirst) return 0
    isFirst = false
    return 5000
  }})
  server.expireAll()
  const achat = openAchat()
  await pass(200)
  const worker = wakeWorker()
  await pass(20_000)
  expect([worker.hasRead, achat.state, renewals.length]).toEqual([true, 'works', 3])
})
