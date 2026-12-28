// The trial of issue #24: tries to break it. The service worker is ended at any moment, achat opens in the middle, pushes come together,
// answers get lost. Afterwards achat must still be signed in, with every message readable.
import assert from 'node:assert/strict'
import {hold, inConversation, until} from './fixture.mjs'
import {addTrial, askWorker, signInWithTokens} from './trialWorker.mjs'

const pause = ms => new Promise(resolve => setTimeout(resolve, ms)) // eslint-disable-line tests/no-waiting -- things have to come at any moment, also by chance

export const run = async world => {
  const {page, context, browserName, app, homeserver, alice, bob, roomId, answers, step} = world
  addTrial(answers)
  const auth = await signInWithTokens(world)
  const sent = []
  const say = async body => {
    await bob.getCrypto().forceDiscardSession(roomId)
    const {event_id: eventId} = await bob.sendTextMessage(roomId, body)
    sent.push(body)
    const {sender, content} = await (await fetch(`${homeserver}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/event/${encodeURIComponent(eventId)}`, {headers: {Authorization: `Bearer ${alice.getAccessToken()}`}})).json()
    return {roomId, sender, content}
  }
  const beside = await context.newPage()
  await beside.goto(`${app}/icon-192.png`)
  const read = push => {
    const reading = askWorker(beside, push)
    reading.catch(() => {}) // the page can be gone before it answers
    return reading
  }
  const first = await say('number 0')
  await until('the engine to know whose device it is', async () => (await read(first)).text === 'number 0')
  const devtools = browserName === 'chromium' ? await context.newCDPSession(beside) : null
  await devtools?.send('ServiceWorker.enable')
  const endWorker = () => devtools.send('ServiceWorker.stopAllWorkers')

  /** Opens achat. It has to get the newest message by itself, still with the login it had. */
  const opens = async () => {
    await page.goto(app)
    await page.getByRole('link', {name: new RegExp(`Secret plans.*${sent.at(-1)}\\b`, 's')}).waitFor()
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
    assert.equal(why, 'refused')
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
    // achat, if it doesn't wait, now has the old login, and only finds out later that it has run out.
    const [letOldGo, asked] = [hold(auth, 'holdOld'), auth.oldAsked]
    const opening = opens()
    opening.catch(() => {}) // looked at below
    await Promise.race([until('achat to ask with the old login', () => auth.oldAsked > asked, 3000).catch(() => {}), pause(3000)])
    goOn()
    await reading
    letOldGo()
    await opening
    step('achat waits for a renewal before it reads the login')
  }
  {
    // achat is open, and slow to notice that its login has run out.
    const [goOn, before] = [hold(auth, 'holdOld'), auth.renewals]
    auth.expireAll()
    const push = await say('number 5')
    const reading = read({...push, content: {...push.content, session_id: 'never comes'}}) // achat may get the real one over a request from before
    setTimeout(goOn, 1500)
    assert.equal((await reading).why, 'achat is open')
    assert.equal(auth.renewals, before)
    await opens()
    step('while achat is open, the worker leaves the login alone')
    await closes()
  }

  const seen = {}
  const ROUNDS = Number(process.env.ROUNDS ?? 25)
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
  await page.getByRole('link', {name: /Secret plans/}).click()
  for (const text of sent.slice(-12)) await inConversation(page, new RegExp(`^${text}$`)).waitFor()
  assert.equal(await page.getByText(/can.t be (read|decrypted)|Waiting for/i).count(), 0)
  step('achat is signed in and has read them all')
}
