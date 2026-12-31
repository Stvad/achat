// A message whose key comes while achat is closed: the service worker gets the key itself (public/sw/fetchKey.js), changes nothing in the
// key store, and the notification that says “New message” then says the text. In Chromium with real pushes and notifications.
import assert from 'node:assert/strict'
import {inConversation, leaveAchat, openSettings, pretendPush, until, untilAllSent} from './fixture.mjs'
import {getToKnow, keyStore, readClosed, sayer, serveWorker, signInWithTokens, untilKnown} from './keyWorker.mjs'

/** The usual one shows no notifications. */
export const channel = 'chromium'

export const prepare = async (context, about) => {
  await pretendPush(context, about)
  await context.addInitScript(() => { if (location.protocol !== 'about:' && !localStorage.getItem('achat.notifications')) localStorage.setItem('achat.notifications', '{"wanted":true}') })
}

export const run = async world => {
  const {page, context, browserName, app, bob, roomId, answers, gate, step, shot} = world
  if (browserName === 'chromium') await context.grantPermissions(['notifications'])
  serveWorker(answers)
  const auth = await signInWithTokens(world)
  const say = sayer(world)
  const beside = await context.newPage()
  await beside.goto(`${app}/icon-192.png`)
  const read = message => readClosed(beside, message)
  const text = async message => (await read(message)).text
  await getToKnow(beside, say)

  await leaveAchat(page, gate)
  let before = await beside.evaluate(keyStore)
  assert.equal(await text(await say('one, with a new key')), 'one, with a new key')
  assert.equal(await text(await say('two, with the same', {isNew: false})), 'two, with the same')
  auth.expireAll()
  const three = await say('three, once the login has run out')
  const {ms, ...how} = await read(three)
  assert.deepEqual(how, {text: 'three, once the login has run out', isRenewed: true, why: undefined})
  assert.equal(auth.renewals, 1)
  const both = await Promise.all([auth.expireAll(), read(await say('four')), read(await say('five'))])
  assert.deepEqual(both.slice(1).map(({text}) => text), ['four', 'five'])
  assert.equal(await beside.evaluate(keyStore), before)
  step(`messages with new keys are read, also with a login that has run out (${ms} ms), and nothing in the key store has changed`)

  const asked = auth.asked
  const many = []
  for (let i = 0; i < 4; i++) many.push(await say(`many ${i}`))
  assert.deepEqual((await Promise.all(many.map(read))).map(({text}) => text), many.map((_, i) => `many ${i}`))
  assert.ok(auth.asked - asked <= 2, 'several at once don’t each ask the server')

  answers.set('/sw/fetching.json', '{"on": false}')
  assert.deepEqual(await read(await say('while it’s switched off')).then(({why}) => why), 'switched off')
  answers.set('/sw/fetching.json', null)
  assert.equal((await read(await say('while nobody can say'))).why, 'switched off')
  answers.delete('/sw/fetching.json')
  step('it can be switched off for everyone, and is off if that can’t be read')

  await page.goto(app)
  await page.getByRole('link', {name: /Secret plans/}).click()
  await untilKnown(beside, 'achat to have the key', three, {mayBeUnsure: true})
  // An answer, so that Bob's app begins a new chain with its next key.
  await page.getByRole('textbox', {name: 'Message', exact: true}).fill('an answer')
  await page.getByRole('button', {name: 'Send', exact: true}).click()
  await inConversation(page, 'an answer').waitFor()
  await untilAllSent(page)
  await until('Bob to have it', () => bob.getRoom(roomId).getLiveTimeline().getEvents().some(event => event.getContent().body === 'an answer'))
  await leaveAchat(page, gate)
  before = await beside.evaluate(keyStore)
  assert.equal(await text(await say('six, in a new chain')), 'six, in a new chain')
  assert.equal(await beside.evaluate(keyStore), before)
  assert.equal(auth.refusals, 0)
  step('achat then gets all keys itself, and it works after an answer, too')
  if (browserName !== 'chromium') return

  const devtools = await context.newCDPSession(beside)
  const registered = new Promise(resolve => devtools.on('ServiceWorker.workerVersionUpdated', ({versions}) => {
    const active = versions.find(({status}) => status === 'activated')
    if (active) resolve(active.registrationId)
  }))
  await devtools.send('ServiceWorker.enable')
  const registrationId = await registered
  const [worker] = context.serviceWorkers()
  await beside.goto('about:blank')
  await until('achat to be closed', () => worker.evaluate(async () => (await self.clients.matchAll({type: 'window', includeUncontrolled: true})).length === 0))
  const push = ({eventId, sender, content: {algorithm, session_id, ciphertext}}) => devtools.send('ServiceWorker.deliverPushMessage', {origin: app, registrationId, data: JSON.stringify(
    {type: 'message', roomId, eventId, threadId: null, unread: 1, sender: {id: sender, name: 'Bob'}, event: {type: 'm.room.encrypted', content: {algorithm, session_id, ciphertext}}})})
  const shown = () => worker.evaluate(async () => (await self.registration.getNotifications()).map(({title, body}) => [title, body]))
  const notes = () => worker.evaluate(async () => (await (await self.keptForNotifications.open()).match('/texts'))?.json())
  // Chromium forgets one that somebody asks for while it's being shown (public/sw/onScreen.js), as an open achat can. This test did now and then, and does it on purpose now.
  await worker.evaluate(() => {
    const show = self.registration.showNotification.bind(self.registration)
    self.given = []
    self.registration.showNotification = (title, options) => {
      const isFirst = self.given.push([options.body, options.silent]) === 1
      let isThere = false
      const showing = show(title, options).finally(() => { isThere = true })
      const {port1, port2} = new MessageChannel()
      const look = () => {
        if (isThere) return port1.close()
        void self.registration.getNotifications()
        port2.postMessage('again') // sooner than any timer
      }
      port1.onmessage = look
      if (isFirst) look()
      return showing
    }
  })
  auth.expireAll()
  await push(await say('See you at 7'))
  await until('the text', async () => (await shown())[0]?.[1].includes('See you at 7')).catch(async error => { throw new Error(`${error.message}: ${JSON.stringify([await shown(), await notes()])}`) })
  const [first, ...later] = await worker.evaluate(() => self.given)
  assert.deepEqual([first, later.at(-1)], [['New message from Bob', false], ['Bob: See you at 7', true]])
  assert.ok(later.length <= 2 && later.slice(0, -1).every(([body, isSilent]) => body === 'New message from Bob' && isSilent), `shown again once at most, and without a sound: ${JSON.stringify(later)}`)
  assert.deepEqual(await shown(), [['Secret plans', 'Bob: See you at 7']])
  const note = await until('the note', async () => {
    const texts = await notes()
    return texts?.filled && texts.notes.at(-1)
  })
  assert.equal(note.fetched.isRenewed, true)
  step(`a notification says “New message”, and the text without a sound after ${note.later} ms`)

  await page.goto(app)
  await openSettings(page)
  const texts = page.locator('details', {hasText: 'Notifications without the text'})
  await texts.locator('summary').click()
  await texts.getByText('the text came after').waitFor()
  await texts.scrollIntoViewIfNeeded()
  await shot('settings')
}
