// The login, when achat and its service worker both renew it (public/sw/login.js): what only a browser shows, because it's about its own locks and
// storage, a worker that's ended and one that sleeps. Afterwards achat must still be signed in, and have every key. In which orders all that can come,
// and what a slow or busy server adds, is in scripts/login-orders.fuzz.test.mjs, and what the engine makes of it in engine-tests/renewals.test.ts.
import assert from 'node:assert/strict'
import {hold, until} from './fixture.mjs'
import {getToKnow, readClosed, sayer, serveWorker, signInWithTokens, untilKnown} from './keyWorker.mjs'

export const everyFewHours = 'that nobody loses the login has random tests (login-orders.fuzz.test.mjs), and `key-fetching` renews it for every change'

/** How often all of it comes by chance: in the rounds on `main` that hold answers back. */
const ROUNDS = Number(process.env.ROUNDS ?? (process.env.LATE ? 8 : 0))
/** For the service worker. achat opens, and closes again, while it waits for an answer, and on a slow machine that takes longer than it would wait. */
const PATIENT_MS = 120_000

/** In the page: the login that's saved, and the one before it. */
const onDisk = async () => {
  const answer = request => new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  const database = await answer(indexedDB.open('achat-session'))
  const store = database.transaction('session').objectStore('session')
  const [now, before] = await Promise.all([answer(store.get('current')), answer(store.get('before'))])
  database.close()
  return {now: /"refresh_token":"([^"]+)"/.exec(new TextDecoder().decode(now))?.[1], before}
}
/** Nothing goes on in achat's workers until this is called, as when a phone has stopped its page. */
const sleep = async ({page, answers}) => {
  const {promise: awake, resolve: wakeUp} = Promise.withResolvers()
  const workers = page.workers()
  assert.ok(workers.length, 'achat has no worker')
  // Each of them: the engine's can be busy, and the one for searching asleep long before it.
  const stillAwake = new Set(workers)
  for (const [i, worker] of workers.entries()) {
    const path = `/asleep/${i}/`
    answers.set(path, async response => {
      stillAwake.delete(worker)
      await awake
      response.writeHead(200).end()
    })
    void worker.evaluate(path => {
      const waiting = new XMLHttpRequest()
      waiting.open('GET', path, false) // nothing else stops a whole worker
      waiting.send()
    }, path).catch(() => stillAwake.delete(worker)) // it can be closed meanwhile
  }
  await until('achat to sleep', () => !stillAwake.size)
  return wakeUp
}
/** In a page beside it: whether the engine's keys can be read, and its login read and renewed. Not while it sleeps in the middle of writing them, or with the lock for the login. */
const canUse = () => Promise.race([new Promise(resolve => setTimeout(resolve, 2000, false)), (async () => {
  if ((await navigator.locks.query()).held.some(({name}) => name === 'achat-login')) return false
  const answer = request => new Promise(resolve => { request.onsuccess = () => resolve(request.result) })
  for (const {name} of (await indexedDB.databases()).filter(({name}) => name === 'achat-session' || name.endsWith('::matrix-sdk-crypto'))) {
    const database = await answer(indexedDB.open(name))
    const stores = [...database.objectStoreNames]
    const reading = answer(database.transaction(stores, name === 'achat-session' ? 'readwrite' : 'readonly').objectStore(stores[0]).count())
    database.close()
    await reading
  }
  return true
})()])
/** In a page beside it: who has the lock for the login, and who waits for it. */
const loginLock = async () => {
  const {held, pending} = await navigator.locks.query()
  const count = locks => locks.filter(({name}) => name === 'achat-login').length
  return {held: count(held), waiting: count(pending)}
}
const pause = ms => new Promise(resolve => setTimeout(resolve, ms)) // eslint-disable-line tests/no-waiting -- things have to come at any moment, also by chance

export const run = async world => {
  const {page, context, browserName, app, answers, step} = world
  serveWorker(answers, {changes: [['fetchKey', 'REST_MS = 10_000', 'REST_MS = 0'], ['login', 'withinMs: 8000', `withinMs: ${PATIENT_MS}`], ['fetchKey', 'WITHIN_MS = 25_000', `WITHIN_MS = ${PATIENT_MS}`]]})
  const auth = await signInWithTokens(world)
  const saying = sayer(world)
  let newest
  const say = async body => (newest = await saying(body))
  const beside = await context.newPage()
  await beside.goto(`${app}/icon-192.png`)
  const read = push => {
    const reading = readClosed(beside, push, PATIENT_MS)
    reading.catch(() => {}) // the page can be gone before it answers
    return reading
  }
  await getToKnow(beside, say)
  const devtools = browserName === 'chromium' ? await context.newCDPSession(beside) : null
  await devtools?.send('ServiceWorker.enable')
  const endWorker = () => devtools.send('ServiceWorker.stopAllWorkers')

  /** Opens achat. It has to get the newest key by itself, still with the login it had. Not by what the list shows: that can miss a key (#721). */
  const opens = async () => {
    await page.goto(app)
    await page.getByRole('link', {name: /Secret plans/}).waitFor().catch(async error => { throw new Error(`${error.message}\nOn the device: ${await beside.evaluate(onDisk).then(({now, before}) => `${auth.nameOf(now)}, and ${auth.nameOf(before?.refresh_token)} before ${auth.nameOf(before?.of)}`)}`) })
    await untilKnown(beside, 'achat to have the newest key', newest, {mayBeUnsure: true})
    assert.equal(auth.refusals, 0, 'a login that was already used was used again')
  }
  const closes = () => page.goto('about:blank')
  const untilSaved = () => until('achat to have saved its new login', async () => (await beside.evaluate(onDisk)).now === auth.newest)
  await opens()
  await closes()

  {
    auth.expireAll()
    const [goOn, before] = [hold(auth, 'hold'), auth.renewals]
    const reading = read(await say('number 1'))
    await until('the renewal to be asked for', () => auth.renewals > before)
    const opening = opens()
    opening.catch(() => {}) // looked at below
    await until('achat to wait for that', async () => (await beside.evaluate(loginLock)).waiting)
    goOn()
    await opening
    assert.equal(auth.renewals, before + 1)
    await reading // with or without the text: achat can have taken the key off the server by then
    step('achat that opens in the middle of a renewal waits for it, and goes on with what that brings')
    await closes()
  }
  if (devtools) {
    auth.expireAll()
    const [goOn, before] = [hold(auth, 'hold'), auth.renewals]
    void read(await say('number 2'))
    await until('the renewal to be asked for', () => auth.renewals > before)
    assert.equal((await beside.evaluate(loginLock)).held, 1)
    await endWorker()
    await until('the lock to be free', async () => !(await beside.evaluate(loginLock)).held) // or achat would wait for nine seconds
    goOn()
    await opens()
    step('a worker that’s ended in the middle of a renewal leaves the lock and a login that works')
    await closes()
  }

  {
    await opens()
    let inTheMiddle = 0
    const fallAsleep = async () => {
      for (;;) {
        const wakeUp = await sleep(world)
        if (await beside.evaluate(canUse)) return wakeUp
        inTheMiddle++
        wakeUp()
        await until('achat to finish writing', () => beside.evaluate(canUse)) // or it would get one step further each time
      }
    }
    const wakeUp = await fallAsleep()
    const before = auth.renewals
    assert.equal((await read(await say('as if achat were closed'))).why, 'achat is open')
    const asleep = async body => {
      const {text, isRenewed} = await read({...await say(body), besideEngine: true})
      return [text, isRenewed, auth.renewals - before]
    }
    assert.deepEqual(await asleep('asleep'), ['asleep', false, 0])
    auth.expireAll()
    assert.deepEqual(await asleep('asleep for longer'), ['asleep for longer', true, 1])
    wakeUp()
    await untilKnown(beside, 'achat to wake up', await say('awake'), {mayBeUnsure: true})
    assert.deepEqual([auth.renewals, auth.refusals], [before + 1, 0], 'achat takes the login that’s there')
    step(`while achat sleeps, the worker reads and renews the login, and achat goes on with that and has every key once it wakes up. It fell asleep in the middle of writing ${inTheMiddle} times before`)
    await closes()
  }

  // From here on neither waits for the other. That's how it is after one has taken the lock from the other, which a phone had put to sleep. What protects
  // the login then is only how it's saved.
  {
    auth.expireAll()
    const [goOn, before] = [hold(auth, 'hold'), auth.renewals]
    const reading = read({...await say('number 3'), withoutLock: true})
    await until('the renewal to be asked for', () => auth.renewals > before)
    auth.hold = null // only that one waits
    await opens()
    await untilSaved()
    assert.equal(auth.renewals, before + 2)
    goOn()
    await reading
    assert.equal((await beside.evaluate(onDisk)).now, auth.newest)
    await closes()
    auth.expireAll()
    await opens()
    step('a worker that was slower than achat doesn’t write its login over the newer one')
    await closes()
  }
  {
    // The server lets each have a new login then, and both work.
    auth.expireAll()
    const [goOn, before] = [hold(auth, 'reading'), auth.reads]
    const reading = read({...await say('number 4'), withoutLock: true})
    await until('the worker’s renewal', () => auth.reads === before + 1)
    const opening = opens()
    opening.catch(() => {}) // looked at below
    await until('achat’s, too', () => auth.reads === before + 2)
    goOn()
    await Promise.all([reading, opening])
    await closes()
    auth.expireAll()
    await opens()
    step('nor does it do harm when both renew at the same moment')
    await closes()
  }

  if (!ROUNDS) return
  const seen = {}
  for (let round = 0; round < ROUNDS; round++) {
    if (Math.random() < 0.7) auth.expireAll()
    const goOn = Math.random() < 0.5 ? hold(auth, 'hold') : () => {}
    const pushes = [await say(`number ${10 + 2 * round}`)]
    if (Math.random() < 0.4) pushes.push(await say(`number ${11 + 2 * round}`))
    const reading = pushes.map(read)
    setTimeout(goOn, Math.random() * 300)
    await pause(Math.random() * (browserName === 'webkit' ? 120 : 60))
    const what = ['open', 'open', ...(devtools ? ['end', 'end and open'] : []), 'wait'][Math.floor(Math.random() * (devtools ? 5 : 3))]
    if (what.startsWith('end')) await endWorker()
    if (what.endsWith('open')) await opens()
    if (what === 'wait') for (const {text, why} of await Promise.all(reading)) {
      assert.ok(text?.startsWith('number'), `with nothing in the way it has to be read, but: ${why}`)
    }
    else for (const one of reading) void one.then(({text, why}) => { seen[text ? 'read' : why] = (seen[text ? 'read' : why] ?? 0) + 1 }).catch(() => {})
    if (what.endsWith('open')) await closes()
    goOn()
  }
  await opens()
  step(`${ROUNDS} rounds of all that by chance. ${auth.renewals} renewals, ${auth.refusals} refused. Where something was in the way: ${JSON.stringify(seen)}`)
}
