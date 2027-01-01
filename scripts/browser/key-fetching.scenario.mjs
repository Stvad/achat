// Signing in as on matrix.org, with a login that runs out, and then a message whose key comes while achat is closed: the service worker gets
// the key itself (public/sw/fetchKey.js), changes nothing in the key store, and the notification that says “New message” then says the text.
// In Chromium with real pushes and notifications.
import assert from 'node:assert/strict'
import {hold, inConversation, leaveAchat, openRoom, openSettings, pretendPush, until, untilAllSent} from './fixture.mjs'
import {getToKnow, keyStore, readClosed, sayer, serveWorker, signInWithTokens, untilKnown} from './keyWorker.mjs'
import {toThePageForSigningIn} from './matrixOrg.mjs'

/** The usual one shows no notifications. */
export const channel = 'chromium'

export const prepare = async (context, about) => {
  await pretendPush(context, about)
  await context.addInitScript(() => { if (location.protocol !== 'about:' && !localStorage.getItem('achat.notifications')) localStorage.setItem('achat.notifications', '{"wanted":true}') })
}

export const run = async world => {
  const {page, context, browserName, app, alice, bob, roomId, answers, gate, step} = world
  if (browserName === 'chromium') await context.grantPermissions(['notifications'])
  await toThePageForSigningIn(world)
  serveWorker(answers)
  const auth = await signInWithTokens(world)
  assert.equal(new URL(page.url()).hash, '', 'the code must leave the address bar')
  assert.equal(await page.evaluate(() => localStorage.getItem('achat.oauth-pending')), null)
  await openRoom(page, /Secret plans/)
  await inConversation(page, 'written before achat existed').waitFor()
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await (await openSettings(page)).getByText(alice.getUserId()).waitFor()
  await page.goBack()
  await page.getByRole('link', {name: /Secret plans/}).waitFor()
  step('a sign-in finished on the server’s page is taken over, and lasts')
  const say = sayer(world)
  const beside = await context.newPage()
  await beside.goto(`${app}/icon-192.png`)
  const read = message => readClosed(beside, message)
  const text = async message => (await read(message)).text
  await getToKnow(beside, say)

  await leaveAchat(page, gate)
  let before = await beside.evaluate(keyStore)
  const one = await say('one, with a new key')
  assert.equal(await text(one), 'one, with a new key')
  assert.equal(await text({...one, onlyCertain: true}), 'one, with a new key', 'it’s certain who wrote it, by what the engine has stored')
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
  if (browserName === 'chromium') await announce(world, {auth, beside, say})

  await leaveAchat(page, gate)
  await beside.goto(`${app}/icon-192.png`)
  const [goOn, sofar] = [hold(auth, 'askedHeld'), auth.asked]
  const reading = read(await say('while achat is signed out'))
  await until('the server to be asked', () => auth.asked > sofar)
  const took = await beside.evaluate(async () => {
    const {name} = (await indexedDB.databases()).find(({name}) => name.endsWith('::matrix-sdk-crypto'))
    const started = performance.now()
    await new Promise(resolve => { indexedDB.deleteDatabase(name).onsuccess = resolve })
    return performance.now() - started
  })
  goOn()
  assert.ok(took < 3000, `deleting the keys had to wait for ${took} ms`)
  assert.equal((await reading).text, undefined)
  assert.equal(await beside.evaluate(async () => (await indexedDB.databases()).some(({name}) => name.endsWith('::matrix-sdk-crypto'))), false)
  step('the keys can be deleted while the server is being asked, as by signing out, and don’t come back')
}

/** With a real push. Leaves achat open. */
const announce = async ({page, context, app, roomId, step, shot}, {auth, beside, say}) => {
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
  // Chromium forgets one that somebody asks for while it's being shown (public/sw/onScreen.js), as an open achat can. So this asks just then.
  await worker.evaluate(() => {
    const show = self.registration.showNotification.bind(self.registration)
    self.given = []
    self.registration.showNotification = (title, options) => {
      const showing = show(title, options)
      if (self.given.push([options.body, options.silent]) > 1) return showing
      const {port1, port2} = new MessageChannel() // sooner than any timer
      port1.onmessage = () => {
        void self.registration.getNotifications() // many at once: only one that begins just then does it
        port2.postMessage('again')
      }
      port2.postMessage('look')
      return showing.finally(() => port1.close())
    }
  })
  auth.expireAll()
  await push(await say('See you at 7'))
  await until('the text', async () => (await shown())[0]?.[1].includes('See you at 7')).catch(async error => { throw new Error(`${error.message}: ${JSON.stringify([await shown(), await notes()])}`) })
  const given = await worker.evaluate(() => self.given)
  assert.deepEqual(given.filter(([, isSilent]) => !isSilent), [['New message from Bob', false]], 'one sound')
  assert.deepEqual(given.at(-1), ['Bob: See you at 7', true])
  assert.ok(given.length <= 3, `shown again once at most: ${JSON.stringify(given)}`)
  assert.deepEqual(await shown(), [['Secret plans', 'Bob: See you at 7']])
  const note = await until('the note', async () => {
    const texts = await notes()
    return texts?.filled && texts.notes.at(-1)
  })
  assert.equal(note.fetched.isRenewed, true)
  step(`a notification says “New message”, and the text without a sound after ${note.later} ms (${given.length > 2 ? 'it was forgotten, and shown again' : 'it wasn’t forgotten'})`)

  await page.goto(app)
  await openSettings(page)
  const texts = page.locator('details', {hasText: 'Notifications without the text'})
  await texts.locator('summary').click()
  await texts.getByText('the text came after').waitFor()
  await texts.scrollIntoViewIfNeeded()
  await shot('settings')
}
