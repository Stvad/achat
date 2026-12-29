// @vitest-environment node
// The login under several achats and service workers, one after the other or at once: public/sw/login.js, and renewals.ts, savedSession.ts
// and soleTab.ts in src/engine. Storage is slow, requests come late, and each can be ended at any moment. Nobody may be signed out by that.
import {createHash} from 'node:crypto'
import {readFileSync} from 'node:fs'
import {stripTypeScriptTypes} from 'node:module'
import {IDBFactory} from 'fake-indexeddb'
import fc from 'fast-check'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {fuzz} from '../src/fuzz.testing.ts'

/** Each achat gets its own copy, with its own browser around it. */
const engineCode = file => {
  const code = stripTypeScriptTypes(readFileSync(file, 'utf8'))
  return `${code.replace(/^import .*$/gm, '').replace(/^export /gm, '')}\nreturn {${[...code.matchAll(/^export const (\w+)/gm)].map(([, one]) => one)}}`
}
const [RENEWALS, SOLE_TAB, SAVED_SESSION, USED_LOGIN] = ['src/engine/renewals.ts', 'src/engine/soleTab.ts', 'src/engine/savedSession.ts', 'src/engine/usedLogin.ts'].map(engineCode)
const LOGIN = `${readFileSync('public/sw/login.js', 'utf8')}\nreturn self`
const later = ms => new Promise(resolve => setTimeout(resolve, ms))
const never = new Promise(() => {})

/** As scripts/browser/authServer.mjs, with the rules of matrix.org's login server. */
const loginServer = () => {
  const [access, refresh] = [new Map(), new Map()]
  const issue = () => {
    const n = refresh.size
    access.set(`access-${n}`, {until: Date.now() + 300_000, isUsed: false, isRevoked: false})
    refresh.set(`refresh-${n}`, {access: `access-${n}`, next: null, isRevoked: false})
    return {access_token: `access-${n}`, refresh_token: `refresh-${n}`}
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
  /** From then on using it again changes nothing. */
  const isUsed = token => access.get(token).isUsed
  const use = token => {
    const one = access.get(token)
    const isActive = one.until > Date.now() && !one.isRevoked
    one.isUsed ||= isActive
    return isActive
  }
  const isGood = token => access.get(token).until > Date.now() && !access.get(token).isRevoked
  return {issue, renew, use, isUsed, isGood}
}
const stored = tokens => new TextEncoder().encode(JSON.stringify({active_account_id: 'x', accounts: [{account_id: 'x', store_id: 's', session: {homeserver: 'https://hs.x', credentials: {client_id: 'c', user: tokens}}}]}))
const tokensIn = bytes => JSON.parse(new TextDecoder().decode(bytes)).accounts[0].session.credentials.user

/** `storageMs`, `thereMs`, `backMs`, and `asksMs`, for a request to the homeserver, say how long the next one takes, for `achat` or the `worker`. */
const device = async ({tokens, before, server, storageMs = () => 0, thereMs = () => 0, backMs = () => 0, asksMs = () => 0}) => {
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
  const held = []
  const queue = []
  const letNextIn = () => {
    for (const one of [...queue]) {
      if (held.some(({name}) => name === one.name)) continue
      queue.splice(queue.indexOf(one), 1)
      one.enter()
    }
  }
  const letGo = lock => {
    if (held.includes(lock)) held.splice(held.indexOf(lock), 1)
    letNextIn()
  }
  const start = who => {
    const me = {isOver: false, awake: Promise.resolve()}
    /** Whoever was ended hears of nothing any more, and whoever sleeps only once it wakes up. */
    const unlessOver = async work => {
      const done = await work
      await me.awake
      return me.isOver ? never : done
    }
    const request = (name, ...rest) => new Promise((resolve, reject) => {
      const [act, {steal, signal} = {}] = rest.toReversed()
      const enter = () => {
        const lock = {name, me, reject}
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
      const waiting = {name, me, enter}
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
        if (me.isOver) return never
        if (String(input).endsWith('/auth_metadata')) return unlessOver(Response.json({token_endpoint: 'https://auth.x/token'}))
        if (input.url?.startsWith('https://hs.x/')) return unlessOver(new Response(null, {status: server.use(input.headers.get('authorization').slice(7)) ? 200 : 401}))
        const token = new URLSearchParams(body ?? await input.text()).get('refresh_token')
        // The server gets it, whatever became of who sent it.
        const answer = later(thereMs(who)).then(() => server.renew(token)).then(async fresh => {
          await later(backMs(who))
          return fresh ? Response.json(fresh) : Response.json({error: 'invalid_grant'}, {status: 400})
        })
        return unlessOver(Promise.race([answer, new Promise((_, reject) => signal?.addEventListener('abort', () => reject(signal.reason)))]))
      },
      // The real one goes by the real time.
      AbortSignal: {timeout: ms => {
        const ending = new AbortController()
        setTimeout(() => ending.abort(new DOMException('late', 'TimeoutError')), ms)
        return ending.signal
      }},
      console: {warn: () => {}},
      // Whoever sleeps does nothing. What was due meanwhile comes once it wakes up.
      setTimeout: (act, ms, ...given) => setTimeout(() => void me.awake.then(() => { if (!me.isOver) act(...given) }), ms),
      // At once: the real one takes real time, which nothing here waits for.
      crypto: {subtle: {digest: async (_, bytes) => Uint8Array.from(createHash('sha256').update(bytes).digest()).buffer}},
    }
    const load = code => new Function('self', ...Object.keys(browser), code)({}, ...Object.values(browser))
    const end = () => {
      me.isOver = true
      queue.filter(one => one.me === me).forEach(one => queue.splice(queue.indexOf(one), 1))
      held.filter(one => one.me === me).forEach(letGo)
    }
    return {load, end, unlessOver, fetch: browser.fetch, me, locks: browser.navigator.locks}
  }

  /** Every achat that's open. */
  const opened = new Set()
  /** achat with its engine. `state` is 'signed out', or 'works'. From then on it asks the server every now and then. */
  const openAchat = () => {
    const {load, end, fetch, me, unlessOver} = start('achat')
    let wake = null
    const achat = {end: () => { opened.delete(achat); end() }, state: undefined, has: undefined, sleep: () => {
      if (!wake) me.awake = new Promise(resolve => { wake = resolve })
    }, wake: () => {
      wake?.()
      wake = null
    }}
    const saved = load(SAVED_SESSION)
    opened.add(achat)
    void (async () => {
      const {replaceWorker, untilLoginIsFree} = load(SOLE_TAB)
      let session
      const renewals = load(RENEWALS).rescueRenewals(fetch, refresh => session.before(refresh))
      const {sayWhatIsUsed} = load(USED_LOGIN)
      const send = sayWhatIsUsed(renewals.fetch)
      const isMine = await replaceWorker(achat.end)
      await untilLoginIsFree()
      session = saved.createSavedSession(isMine, renewals)
      let tokens = tokensIn(await session.load())
      achat.has = tokens
      while (!me.isOver) {
        const {ok} = await send(new Request('https://hs.x/sync', {headers: {authorization: `Bearer ${tokens.access_token}`}}))
        if (me.isOver) return
        if (ok) {
          achat.state = 'works'
          await unlessOver(later(100_000))
          continue
        }
        const answer = await renewals.fetch(new Request('https://auth.x/token', {method: 'POST', body: new URLSearchParams({grant_type: 'refresh_token', refresh_token: tokens.refresh_token})})).catch(() => null)
        if (answer?.status === 400) return void (achat.state = 'signed out')
        // The engine goes on at once.
        if (answer) {
          achat.has = tokens = await answer.json()
          void session.save(stored(tokens)).catch(() => {})
        }
        else await later(1000)
      }
    })()
    return achat
  }
  /** `besideEngine` if it may go on beside one, as after an open achat hasn't got a key itself (`openText` in public/sw.js). */
  const wakeWorker = ({besideEngine = true} = {}) => {
    const {load, end, unlessOver} = start('worker')
    const {borrowLogin, renewLogin} = load(LOGIN)
    /** The first use of a login ends the one before it. So nobody may still have that, whether or not achat was open when this began. */
    const use = token => {
      const others = [...opened].filter(({has}) => has && has.access_token !== token)
      if (!server.isUsed(token) && server.isGood(token) && others.length) worker.wrong = 'ended the login that achat has'
      return server.use(token)
    }
    /** `hasRead` if it could ask the homeserver, and `hasRenewed` once it was given another login for that. `wrong` is what it must not do
     *  beside an engine that was there all the time. */
    const worker = {end, hasRead: false, hasRenewed: false, wrong: undefined}
    const engine = () => held.find(({name}) => name === 'achat-engine')
    const before = engine()
    const isBeside = () => !!before && before === engine()
    void (async () => {
      const {token, why} = await borrowLogin({besideEngine})
      if (why) return
      if (isBeside() && !server.isUsed(token)) worker.wrong = 'used a login before the engine did'
      await unlessOver(later(asksMs()))
      worker.hasRead = use(token)
      if (worker.hasRead) return
      await renewLogin(token, async ({token}) => {
        worker.hasRenewed = true
        if (isBeside()) worker.wrong = 'renewed the login'
        await unlessOver(later(thereMs()))
        return {status: use(token) ? undefined : 401}
      })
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
  /** As the service worker saves it, over the one `before` and no other, but doesn't use it. */
  const putOnDisk = (login, before) => new Promise(resolve => {
    const opening = databases.open('achat-session', 1)
    opening.onsuccess = () => {
      const writing = opening.result.transaction('session', 'readwrite')
      const store = writing.objectStore('session')
      store.get('current').onsuccess = ({target: {result}}) => {
        if (tokensIn(result).refresh_token !== before.refresh_token) return
        store.put(stored(login), 'current')
        store.put({of: login.refresh_token, ...before}, 'before')
      }
      writing.oncomplete = () => resolve(opening.result.close())
    }
  })
  /** A service worker renews the login, and saves it only after `ms`. Resolves once the server has renewed it, so achat can open meanwhile. */
  const renewSlowly = async ms => {
    if (held.some(({name}) => name === 'achat-login' || name === 'achat-engine')) return
    const {promise: isRenewed, resolve} = Promise.withResolvers()
    void start('worker').locks.request('achat-login', async () => {
      const before = await tokensOnDisk()
      const next = server.renew(before.refresh_token)
      resolve()
      await later(ms)
      if (next) await putOnDisk(next, before)
    })
    await isRenewed
  }
  return {openAchat, wakeWorker, putOnDisk, renewSlowly, tokensOnDisk, onDisk: async () => (await tokensOnDisk()).refresh_token}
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
afterEach(() => void vi.useRealTimers())

/** As this achat leaves it: the newest, with the one before beside it. */
const renewedOnce = server => {
  const first = server.issue()
  const tokens = server.renew(first.refresh_token)
  server.use(tokens.access_token)
  return {tokens, before: {of: tokens.refresh_token, ...first}}
}
/** A renewal that came late has ended the newest login, and the one before works again. */
const endedLate = () => {
  const server = loginServer()
  const first = server.issue()
  const tokens = server.renew(first.refresh_token)
  server.renew(first.refresh_token)
  return {server, tokens, before: {of: tokens.refresh_token, ...first}}
}

it('leaves the one before for an achat that opens while the service worker is slow to put that back', async () => {
  let [storage, there] = [0, 0]
  const {server, ...login} = endedLate()
  let isRefused = false
  const slowsDown = {...server, renew: token => {
    storage = isRefused ? 0 : 4000
    isRefused = true
    return server.renew(token)
  }}
  const {openAchat, wakeWorker, onDisk} = await device({...login, server: slowsDown, storageMs: () => storage, thereMs: () => there})
  wakeWorker()
  while (!isRefused) await pass(1)
  await pass(3)
  ;[storage, there] = [0, 1500]
  const achat = openAchat()
  await pass(4200)
  expect(await onDisk(), 'it’s put back by now').toBe(login.before.refresh_token)
  await pass(10_000)
  expect(achat.state).toBe('works')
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
  const renew = vi.fn(server.renew)
  for (const left of [undefined, {...before, of: 'an earlier one'}]) {
    const {wakeWorker, openAchat} = await device({tokens, before: left, server: {...server, renew}})
    await pass(300_000)
    wakeWorker()
    await pass(9000)
    expect(renew).not.toHaveBeenCalled()
    if (!left) continue
    // This achat renews it itself, and from then on the service worker can.
    openAchat()
    await pass(1000)
    expect(renew).toHaveBeenCalledTimes(1)
  }
})

it('leaves the login alone while achat is open', async () => {
  const server = loginServer()
  const login = renewedOnce(server)
  const renew = vi.fn(server.renew)
  const {openAchat, wakeWorker} = await device({...login, server: {...server, renew}, thereMs: inOrder(3000)})
  await pass(300_000)
  const achat = openAchat()
  await pass(100)
  wakeWorker()
  await pass(10_000)
  expect(renew, 'only by achat').toHaveBeenCalledTimes(1)
  expect(achat.state).toBe('works')
})

it('doesn’t use a new login if an achat that didn’t wait has read the old one meanwhile', async () => {
  const server = loginServer()
  // The service worker's answer takes four seconds. achat waits for three, and then its own request takes two.
  const {openAchat, wakeWorker} = await device({...renewedOnce(server), server, thereMs: inOrder(0, 2000), backMs: inOrder(4000)})
  await pass(300_000)
  wakeWorker()
  await pass(100)
  const achat = openAchat()
  await pass(15_000)
  expect(achat.state).toBe('works')
})

it('puts back the one before at once when the new login has been ended by its first use', async () => {
  const server = loginServer()
  const {tokens, before} = renewedOnce(server)
  // The first request is given up after eight seconds, and comes after nine: just before the second worker uses its new login.
  const {wakeWorker, onDisk} = await device({tokens, before, server, thereMs: inOrder(9000, 0, 1000)})
  await pass(300_000)
  wakeWorker()
  await pass(8500)
  wakeWorker()
  await pass(3000)
  expect(await onDisk()).toBe(tokens.refresh_token)
})

it('uses no login beside achat that achat itself hasn’t used, because that could end the one that it has', async () => {
  const server = loginServer()
  let [storage, there] = [0, 0]
  const slowsDown = {...server, renew: token => {
    storage = 3500
    return server.renew(token)
  }}
  const {openAchat, wakeWorker, onDisk} = await device({...renewedOnce(server), server: slowsDown, storageMs: () => storage, thereMs: () => there})
  await pass(300_000)
  // achat gives up waiting for the service worker, whose new login takes long to be saved, and reads the old one.
  wakeWorker()
  while (!storage) await pass(1)
  await pass(100)
  ;[storage, there] = [0, 2000]
  const achat = openAchat()
  while (await onDisk() === 'refresh-1') await pass(10)
  there = 0
  const second = wakeWorker()
  await pass(10_000)
  expect(achat.state).toBe('works')
  expect(second.hasRead).toBe(false)
})

it('goes by the login that’s on the device, not by one that achat used before', async () => {
  const server = loginServer()
  const login = renewedOnce(server)
  const {openAchat, wakeWorker, putOnDisk} = await device({...login, server})
  openAchat()
  await pass(1000)
  const next = server.renew(login.tokens.refresh_token)
  await putOnDisk(next, login.tokens)
  const worker = wakeWorker()
  await pass(1000)
  expect([worker.hasRead, server.isUsed(next.access_token)]).toEqual([false, false])
})

it('uses no login beside achat unless it was told that it may, not even one that achat has used', async () => {
  const server = loginServer()
  const {openAchat, wakeWorker} = await device({...renewedOnce(server), server})
  openAchat()
  await pass(1000)
  const [off, on] = [wakeWorker({besideEngine: false}), wakeWorker()]
  await pass(1000)
  expect([off.hasRead, on.hasRead]).toEqual([false, true])
})

it('reads beside an achat that sleeps, for as long as the server takes the login, and never renews it', async () => {
  const server = loginServer()
  const login = renewedOnce(server)
  const renew = vi.fn(server.renew)
  const {openAchat, wakeWorker, onDisk} = await device({...login, server: {...server, renew}})
  const achat = openAchat()
  await pass(1000)
  achat.sleep()
  const soon = wakeWorker()
  await pass(300_000)
  const later = wakeWorker()
  await pass(10_000)
  expect([soon.hasRead, later.hasRead, later.hasRenewed]).toEqual([true, false, false])
  expect([renew.mock.calls.length, await onDisk()]).toEqual([0, login.tokens.refresh_token])
  achat.wake()
  await pass(105_000)
  expect([achat.state, renew.mock.calls.length]).toEqual(['works', 1])
})

// The checks for an engine that has come meanwhile matter only when several things are slow at once. Chance hardly ever has that.
const STEP_MS = process.env.FUZZ_TIME_MS ? 250 : 1000
it.each([0, 3500].flatMap(saves => [0, 4000].map(answers => [saves, answers])))('loses no login at whatever moment of a renewal achat opens: saving takes %i ms, and the answer %i ms', async (saves, answers) => {
  for (const [asks, renews] of [[0, 0], [0, 6000], [2000, 0], [2000, 6000]])
    for (let opensAfter = 100; opensAfter < 8000; opensAfter += STEP_MS) {
      const server = loginServer()
      let isRenewed = false
      const {openAchat, wakeWorker} = await device({
        ...renewedOnce(server), asksMs: () => asks,
        server: {...server, renew: token => {
          isRenewed = true // only saving is slow, or it gives up before that
          return server.renew(token)
        }},
        storageMs: who => (who === 'worker' && isRenewed ? saves : 0), backMs: who => (who === 'worker' ? answers : 0), thereMs: who => (who === 'achat' ? renews : 0),
      })
      await pass(300_000)
      const workers = [wakeWorker()]
      await pass(opensAfter)
      const achat = openAchat()
      await pass(8000)
      workers.push(wakeWorker())
      await pass(20_000)
      const when = JSON.stringify({opensAfter, asks, renews})
      expect(workers.map(({wrong}) => wrong).filter(Boolean), when).toEqual([])
      expect(achat.state, when).toBe('works')
    }
}, 120_000)

const mostly = (usual, often, rare) => fc.oneof({weight: 4, arbitrary: fc.nat(usual)}, {weight: often, arbitrary: fc.nat(rare)})
const times = arbitrary => fc.infiniteStream(arbitrary).map(stream => () => stream.next().value)
fuzz('nobody is signed out, whatever comes when', 30, fc.asyncProperty(
  times(mostly(40, 1, 5000)), times(mostly(200, 1, 20_000)), times(mostly(200, 1, 12_000)),
  fc.array(fc.record({isAchat: fc.boolean(), ms: mostly(1500, 4, 14_000), isEnded: fc.boolean(), expires: fc.nat(4).map(one => !one)}), {minLength: 1, maxLength: 6}),
  async (storageMs, thereMs, backMs, visits) => {
    const server = loginServer()
    const {openAchat, wakeWorker} = await device({...renewedOnce(server), server, storageMs, thereMs, backMs})
    await pass(300_000)
    for (const {isAchat, ms, isEnded, expires} of visits) {
      const one = isAchat ? openAchat() : wakeWorker()
      await pass(ms)
      if (isAchat || isEnded) one.end()
      expect(one.state).not.toBe('signed out')
      if (expires) await pass(300_000)
    }
    const last = openAchat()
    await pass(60_000)
    expect(last.state).not.toBe('signed out')
  },
))

/** Often as long as achat waits for the service worker's renewal, because what comes just after that is where a login can be lost. */
const delays = usual => times(fc.oneof({weight: 6, arbitrary: fc.nat(usual)}, {weight: 1, arbitrary: fc.integer({min: 1000, max: 5000})}, {weight: 1, arbitrary: fc.nat(12_000)}))
fuzz('beside an achat, asleep or not, the service worker renews nothing and is never the first to use a login, and nobody is signed out', 30, fc.asyncProperty(
  // Not so slow that achat uses a login before it's saved, after ten seconds. Closing it then can sign it out (decision 25).
  times(fc.oneof({weight: 9, arbitrary: fc.nat(40)}, {weight: 1, arbitrary: fc.integer({min: 500, max: 1400})})), delays(200), delays(200),
  fc.array(fc.record({does: fc.constantFrom('push', 'push', 'push', 'sleep', 'wake', 'open', 'open', 'close', 'expire', 'stop', 'open too soon', 'open too soon'), ms: fc.oneof(fc.nat(200), fc.nat(4000), fc.nat(14_000))}), {minLength: 1, maxLength: 14}),
  times(fc.nat(8000)),
  async (storageMs, thereMs, backMs, steps, lateMs) => {
    const server = loginServer()
    const {openAchat, wakeWorker, renewSlowly} = await device({...renewedOnce(server), server, storageMs, thereMs, backMs, asksMs: lateMs})
    const workers = []
    let achat
    const check = () => {
      expect(achat?.state).not.toBe('signed out')
      expect(workers.map(({wrong}) => wrong).filter(Boolean)).toEqual([])
    }
    for (const {does, ms} of steps) {
      if (does === 'push') workers.push(wakeWorker())
      else if (does === 'stop') workers.at(-1)?.end()
      else if (does === 'expire') await pass(300_000)
      else if (does === 'open') achat ??= openAchat()
      else if (does === 'open too soon') { // the service worker has just renewed the login, and that's saved only later
        if (achat) continue
        await renewSlowly(lateMs())
        achat = openAchat()
      }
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
    await pass(60_000)
    check()
  },
))
