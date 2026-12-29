// @vitest-environment node
// The login under several achats and service workers, one after the other or at once: public/sw/login.js, and renewals.ts, savedSession.ts
// and soleTab.ts in src/engine. Storage is slow, requests come late, and each can be ended at any moment. Nobody may be signed out by that.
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
const [RENEWALS, SOLE_TAB, SAVED_SESSION] = ['src/engine/renewals.ts', 'src/engine/soleTab.ts', 'src/engine/savedSession.ts'].map(engineCode)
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
  const use = token => {
    const one = access.get(token)
    const isActive = one.until > Date.now() && !one.isRevoked
    one.isUsed ||= isActive
    return isActive
  }
  return {issue, renew, use}
}
const stored = tokens => new TextEncoder().encode(JSON.stringify({active_account_id: 'x', accounts: [{account_id: 'x', store_id: 's', session: {homeserver: 'https://hs.x', credentials: {client_id: 'c', user: {device_id: 'D', ...tokens}}}}]}))
const tokensIn = bytes => JSON.parse(new TextDecoder().decode(bytes)).accounts[0].session.credentials.user

/** `storageMs`, `thereMs` and `backMs` say how long the next one takes. */
const device = async ({tokens, before, server, savesAtStart = () => false, storageMs = () => 0, thereMs = () => 0, backMs = () => 0}) => {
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
      if (held.some(({name, isShared}) => name === one.name && !(isShared && one.isShared))) continue
      queue.splice(queue.indexOf(one), 1)
      one.enter()
    }
  }
  const letGo = lock => {
    if (held.includes(lock)) held.splice(held.indexOf(lock), 1)
    letNextIn()
  }
  const start = () => {
    const me = {isOver: false, awake: Promise.resolve()}
    /** Whoever was ended hears of nothing any more, and whoever sleeps only once it wakes up. */
    const unlessOver = async work => {
      const done = await work
      await me.awake
      return me.isOver ? never : done
    }
    const request = (name, ...rest) => new Promise((resolve, reject) => {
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
        databases: () => unlessOver(later(storageMs()).then(() => databases.databases())),
        open: (...given) => {
          const opening = {}
          void unlessOver(later(storageMs())).then(() => {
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
        const answer = later(thereMs()).then(() => server.renew(token)).then(async fresh => {
          await later(backMs())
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
    }
    const load = code => new Function('self', ...Object.keys(browser), code)({}, ...Object.values(browser))
    const end = () => {
      me.isOver = true
      queue.filter(one => one.me === me).forEach(one => queue.splice(queue.indexOf(one), 1))
      held.filter(one => one.me === me).forEach(letGo)
    }
    return {load, end, unlessOver, fetch: browser.fetch, me}
  }

  /** achat with its engine. `state` is 'signed out', or 'works'. From then on it asks the server every now and then. With `isOld` it's one
   *  that doesn't know that the service worker may renew the login meanwhile. */
  const openAchat = ({isOld = false} = {}) => {
    const {load, end, fetch, me, unlessOver} = start()
    let wake = () => {}
    const achat = {end, state: undefined, sleep: () => { me.awake = new Promise(resolve => { wake = resolve }) }, wake: () => wake()}
    const saved = load(SAVED_SESSION)
    void (async () => {
      const {replaceWorker, untilLoginIsFree, shareLogin, holdLogin} = load(SOLE_TAB)
      let session
      const renewals = load(RENEWALS).rescueRenewals(fetch, isOld ? {before: refresh => session.before(refresh), newer: async () => undefined} : {before: refresh => session.before(refresh), newer: refresh => session.newer(refresh)}, isOld ? async () => () => {} : holdLogin)
      const isMine = await replaceWorker(end)
      if (!isOld) await shareLogin()
      await untilLoginIsFree()
      session = saved.createSavedSession(isMine, renewals)
      let tokens = tokensIn(await session.load())
      if (savesAtStart()) void session.save(stored(tokens)).catch(() => {})
      while (!me.isOver) {
        const {ok} = await renewals.fetch(new Request('https://hs.x/sync', {headers: {authorization: `Bearer ${tokens.access_token}`}}))
        if (me.isOver) return
        if (ok) {
          achat.state = 'works'
          await unlessOver(later(30_000))
          continue
        }
        const answer = await renewals.fetch(new Request('https://auth.x/token', {method: 'POST', body: new URLSearchParams({grant_type: 'refresh_token', refresh_token: tokens.refresh_token})})).catch(() => null)
        if (answer?.status === 400) return void (achat.state = 'signed out')
        // The engine goes on at once.
        if (answer) void session.save(stored(tokens = await answer.json())).catch(() => {})
        else await later(1000)
      }
    })()
    return achat
  }
  const wakeWorker = () => {
    const {load, end, unlessOver} = start()
    const {borrowLogin, renewLogin} = load(LOGIN)
    const worker = {end, isDone: false}
    void (async () => {
      const {token, why} = await borrowLogin()
      if (why || server.use(token)) return
      await renewLogin(token, async ({token}) => {
        await unlessOver(later(thereMs()))
        return {status: server.use(token) ? undefined : 401}
      })
    })().catch(() => {}).finally(() => { worker.isDone = true }) // it ran out of time
    return worker
  }
  return {openAchat, wakeWorker, onDisk: () => new Promise(resolve => {
    const opening = databases.open('achat-session', 1)
    opening.onsuccess = () => {
      const reading = opening.result.transaction('session').objectStore('session').get('current')
      reading.onsuccess = () => {
        opening.result.close()
        resolve(tokensIn(reading.result).refresh_token)
      }
    }
  })}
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

it('renews the login while achat sleeps, and achat goes on with that once it wakes up', async () => {
  const server = loginServer()
  const renew = vi.fn(server.renew)
  const {openAchat, wakeWorker, onDisk} = await device({...renewedOnce(server), server: {...server, renew}})
  const achat = openAchat()
  await pass(1000)
  achat.sleep()
  for (const times of [1, 2]) { // the second time, achat's own login is two older
    await pass(300_000)
    wakeWorker()
    await pass(1000)
    expect(renew).toHaveBeenCalledTimes(times)
  }
  achat.wake()
  await pass(35_000)
  expect(achat.state).toBe('works')
  expect(renew, 'it takes the one that’s there').toHaveBeenCalledTimes(2)
  await pass(300_000)
  expect(achat.state).toBe('works')
  expect(renew, 'and then renews it itself').toHaveBeenCalledTimes(3)
  achat.end()
  const next = openAchat()
  await pass(1000)
  expect([next.state, await onDisk()]).toEqual(['works', 'refresh-4'])
})

it('leaves the login alone while an achat is open that doesn’t know of this, also with one asleep that does', async () => {
  const server = loginServer()
  const renew = vi.fn(server.renew)
  const {openAchat, wakeWorker} = await device({...renewedOnce(server), server: {...server, renew}})
  openAchat().sleep()
  await pass(1000)
  const old = openAchat({isOld: true})
  await pass(1000)
  old.sleep()
  await pass(300_000)
  wakeWorker()
  await pass(10_000)
  expect(renew).not.toHaveBeenCalled()
})

it('leaves the login alone while achat sleeps in the middle of renewing it', async () => {
  const server = loginServer()
  const renew = vi.fn(server.renew)
  const {openAchat, wakeWorker} = await device({...renewedOnce(server), server: {...server, renew}, backMs: inOrder(500)})
  await pass(300_000)
  const achat = openAchat()
  while (!renew.mock.calls.length) await pass(10)
  achat.sleep()
  await pass(300_000)
  const worker = wakeWorker()
  await pass(5000)
  expect([worker.isDone, renew.mock.calls.length], 'and doesn’t wait for that').toEqual([true, 1])
  achat.wake()
  await pass(5000)
  expect(achat.state).toBe('works')
})

it('starts again while another achat sleeps in the middle of renewing the login', async () => {
  const server = loginServer()
  const renew = vi.fn(server.renew)
  const {openAchat} = await device({...renewedOnce(server), server: {...server, renew}, backMs: inOrder(500)})
  await pass(300_000)
  const asleep = openAchat()
  while (!renew.mock.calls.length) await pass(10)
  asleep.sleep()
  const next = openAchat()
  await pass(15_000)
  expect(next.state).toBe('works')
  asleep.wake()
  await pass(300_000)
  expect(next.state).toBe('works')
})

it('keeps the login that it has just got, when the storage didn’t say in time that the service worker had got one', async () => {
  const server = loginServer()
  let storage = 0
  let there = 0
  const {openAchat, wakeWorker, onDisk} = await device({...renewedOnce(server), server, storageMs: () => storage, thereMs: () => there})
  const achat = openAchat()
  await pass(1000)
  achat.sleep()
  await pass(300_000)
  const worker = wakeWorker()
  there = 50
  while (await onDisk() === 'refresh-1') await pass(1)
  worker.end() // it has saved the new login, and never uses it
  ;[storage, there] = [11_000, 0]
  achat.wake()
  await pass(35_000)
  storage = 0
  await pass(20_000)
  expect(achat.state).toBe('works')
  achat.end()
  await pass(300_000)
  const next = openAchat()
  await pass(5000)
  expect(next.state).toBe('works')
})

it('doesn’t write its older login over the one that the service worker got while achat was starting', async () => {
  const server = loginServer()
  const {openAchat, wakeWorker, onDisk} = await device({...renewedOnce(server), server, savesAtStart: () => true, storageMs: () => slow})
  let slow = 0
  await pass(300_000)
  slow = 20
  const achat = openAchat()
  await pass(65)
  slow = 0
  wakeWorker()
  await pass(400)
  achat.end()
  expect(await onDisk()).toBe('refresh-2')
})

const mostly = (usual, often, rare) => fc.oneof({weight: 4, arbitrary: fc.nat(usual)}, {weight: often, arbitrary: fc.nat(rare)})
const times = arbitrary => fc.infiniteStream(arbitrary).map(stream => () => stream.next().value)
fuzz('nobody is signed out, whatever comes when', 60, fc.asyncProperty(
  times(mostly(40, 1, 5000)), times(mostly(200, 1, 20_000)), times(mostly(200, 1, 12_000)),
  fc.array(fc.record({isAchat: fc.boolean(), ms: mostly(1500, 4, 14_000), isEnded: fc.boolean(), expires: fc.nat(4).map(one => !one)}), {minLength: 1, maxLength: 6}),
  times(fc.boolean()),
  async (storageMs, thereMs, backMs, visits, savesAtStart) => {
    const server = loginServer()
    const {openAchat, wakeWorker} = await device({...renewedOnce(server), server, storageMs, thereMs, backMs, savesAtStart})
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

fuzz('nobody is signed out while achat sleeps and wakes up, whatever comes when', 60, fc.asyncProperty(
  times(mostly(40, 1, 5000)), times(mostly(200, 1, 20_000)), times(mostly(200, 1, 12_000)), times(fc.boolean()),
  fc.array(fc.record({does: fc.constantFrom('push', 'push', 'sleep', 'wake', 'end', 'expire', 'stop'), ms: mostly(1500, 4, 14_000)}), {minLength: 1, maxLength: 12}),
  async (storageMs, thereMs, backMs, savesAtStart, steps) => {
    const server = loginServer()
    const {openAchat, wakeWorker} = await device({...renewedOnce(server), server, storageMs, thereMs, backMs, savesAtStart})
    let [achat, worker] = [openAchat()]
    for (const {does, ms} of steps) {
      if (does === 'push') worker = wakeWorker()
      else if (does === 'stop') worker?.end()
      else if (does === 'expire') await pass(300_000)
      else achat[does]()
      if (does === 'end') achat = openAchat()
      await pass(ms)
      expect(achat.state).not.toBe('signed out')
    }
    achat.wake()
    await pass(60_000)
    expect(achat.state).not.toBe('signed out')
    achat.end()
    const last = openAchat()
    await pass(60_000)
    expect(last.state).not.toBe('signed out')
  },
))
