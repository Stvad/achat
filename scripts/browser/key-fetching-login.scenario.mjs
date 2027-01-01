// The login, while achat gets keys during its absence (public/sw/login.js). The service worker is ended at any moment, achat opens in the
// middle, pushes come together, answers get lost or come late. Afterwards achat must still be signed in, and have every key.
import assert from 'node:assert/strict'
import {hold, inConversation, until} from './fixture.mjs'
import {getToKnow, readClosed, sayer, serveWorker, signInWithTokens, untilKnown} from './keyWorker.mjs'

export const everyFewHours = 'that nobody loses the login has random tests (login-orders.fuzz.test.mjs), and `key-fetching` renews it for every change'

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
const pause = ms => new Promise(resolve => setTimeout(resolve, ms)) // eslint-disable-line tests/no-waiting -- things have to come at any moment, also by chance

export const run = async world => {
  const {page, context, browserName, app, answers, step} = world
  serveWorker(answers, {changes: [['fetchKey', 'REST_MS = 10_000', 'REST_MS = 0']]})
  const auth = await signInWithTokens(world)
  const sent = []
  const saying = sayer(world)
  let newest
  const say = async body => {
    sent.push(body)
    return (newest = await saying(body))
  }
  const beside = await context.newPage()
  await beside.goto(`${app}/icon-192.png`)
  const read = push => {
    const reading = readClosed(beside, push)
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
  await opens()
  await closes()

  {
    auth.expireAll()
    const goOn = hold(auth, 'hold')
    const reading = read(await say('number 1'))
    await until('the renewal to be asked for', () => auth.renewals === 1)
    const opening = opens()
    opening.catch(() => {}) // looked at below
    await pause(700)
    goOn()
    await opening
    step(`achat opened in the middle of a renewal: the worker said ${JSON.stringify(await reading)}`)
    await closes()
  }
  {
    auth.expireAll()
    auth.loseNext = true
    const {why} = await read(await say('number 2'))
    assert.equal(why, 'not renewed')
    await opens()
    step('the answer with the new login got lost')
    await closes()
  }
  if (devtools) {
    auth.expireAll()
    const goOn = hold(auth, 'hold')
    const before = auth.renewals
    void read(await say('number 3'))
    await until('the renewal to be asked for', () => auth.renewals > before)
    await endWorker()
    goOn()
    await opens()
    step('the worker was ended in the middle of a renewal')
    await closes()
  }

  {
    auth.expireAll()
    const [goOn, before] = [hold(auth, 'hold'), auth.renewals]
    const reading = read(await say('number 4'))
    await until('the renewal to be asked for', () => auth.renewals > before)
    // achat has the old login now, and gets the new one from the device once the server doesn't take that any more.
    const opening = opens()
    opening.catch(() => {}) // looked at below
    await pause(700)
    goOn()
    await reading
    await opening
    assert.equal(auth.renewals, before + 1)
    step('achat that opens during a renewal goes on with what that brings')
  }
  {
    // achat is open, and slow to notice that its login has run out.
    const [goOn, sofar] = [hold(auth, 'holdOld'), auth.renewals]
    auth.expireAll()
    const push = await say('number 5')
    const reading = read({...push, content: {...push.content, session_id: 'never comes'}}) // achat may get the real one over a request from before
    setTimeout(goOn, 1500)
    const {why, isRenewed} = await reading
    assert.deepEqual([why, isRenewed], ['achat is open', false])
    await opens()
    step('while achat is open, the worker leaves the login alone')
    await until('achat to have a login that works', async () => auth.renewals > sofar && (await beside.evaluate(onDisk)).now === auth.newest)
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
    answers.set('/sw/fetching.json', '{"on": false}')
    assert.equal((await read({...await say('while it’s switched off for everyone'), besideEngine: true})).why, 'switched off')
    answers.delete('/sw/fetching.json')
    const {text, ...how} = await read({...await say('asleep'), besideEngine: true})
    assert.deepEqual([text, how.isRenewed, auth.renewals], ['asleep', false, before], JSON.stringify(how))
    auth.expireAll()
    for (const [i, body] of ['asleep for longer', 'and longer still'].entries()) {
      const {text, ...how} = await read({...await say(body), besideEngine: true})
      assert.deepEqual([text, how.isRenewed, auth.renewals], [body, true, before + i + 1], JSON.stringify(how))
      if (!i) auth.expireAll()
    }
    wakeUp()
    await untilKnown(beside, 'achat to wake up', await say('awake'), {mayBeUnsure: true})
    assert.deepEqual([auth.renewals, auth.refusals], [before + 2, 0], 'achat takes the login that’s there')

    // The one that the worker got last can have run out as well. The engine would take that for a failure, and wait, longer each time.
    const wakeAgain = await fallAsleep()
    auth.expireAll()
    auth.lastsMs = 31_000 // achat hands over none that has less than half a minute left
    assert.equal((await read({...await say('asleep once more'), besideEngine: true})).isRenewed, true)
    const runsOut = auth.nameOf(auth.newest)
    await pause(1500)
    auth.expireAll()
    auth.lastsMs = 300_000
    auth.triedInVain.clear()
    wakeAgain()
    await untilKnown(beside, 'achat to wake up again', await say('awake again'), {mayBeUnsure: true})
    assert.deepEqual([auth.renewals, auth.triedInVain.has(runsOut)], [before + 4, false], [...auth.triedInVain].join())
    await opens()
    step(`while achat sleeps, the worker reads and renews the login, and achat goes on with that and has every key once it wakes up. It fell asleep in the middle of writing ${inTheMiddle} times before`)
    await closes()
  }

  const seen = {}
  const ROUNDS = Number(process.env.ROUNDS ?? 8)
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
  await page.reload()
  await page.getByRole('link', {name: /Secret plans/}).click()
  await inConversation(page, new RegExp(`^${sent.at(-1)}$`)).waitFor()
  step('achat is signed in, and reads what came')
}
