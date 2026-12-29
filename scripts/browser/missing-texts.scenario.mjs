// Why a notification came without its text, noted by the real service worker with the engine's real keys, and shown in Settings.
import assert from 'node:assert/strict'
import {openSettings, pretendPush, signOut, until} from './fixture.mjs'

/** The usual one shows no notifications. */
export const channel = 'chromium'

export const prepare = async (context, about) => {
  await pretendPush(context, about)
  await context.addInitScript(() => { if (location.protocol !== 'about:' && !localStorage.getItem('achat.notifications')) localStorage.setItem('achat.notifications', '{"wanted":true}') })
}

export const run = async ({page, context, browserName, app, answers, homeserver, alice, bob, roomId, signIn, unlock, step, shot}) => {
  if (browserName !== 'chromium') return step('only where pushes can be made')
  await context.grantPermissions(['notifications'])
  answers.set('/sw/fetching.json', '{"on": false}') // or achat gets the key itself (key-fetching.scenario.mjs)
  await page.goto(app)
  await signIn()
  await unlock()
  const devtools = await context.newCDPSession(page)
  const registered = new Promise(resolve => devtools.on('ServiceWorker.workerVersionUpdated', ({versions}) => {
    const active = versions.find(({status}) => status === 'activated')
    if (active) resolve(active.registrationId)
  }))
  await devtools.send('ServiceWorker.enable')
  const registrationId = await registered
  const [worker] = context.serviceWorkers()
  const kept = path => worker.evaluate(async path => (await (await (await caches.open('achat-room-names-v1')).match(path))?.json()) ?? null, path)

  /** Bob writes, and it arrives as the homeserver and our gateway would send it on. */
  const said = async body => {
    const {event_id: eventId} = await bob.sendTextMessage(roomId, body)
    const {sender, content} = await (await fetch(`${homeserver}/_matrix/client/v3/rooms/${encodeURIComponent(roomId)}/event/${encodeURIComponent(eventId)}`, {headers: {Authorization: `Bearer ${alice.getAccessToken()}`}})).json()
    const {algorithm, session_id, ciphertext} = content
    return {type: 'message', roomId, eventId, threadId: null, unread: 1, sender: {id: sender, name: 'Bob'}, event: {type: 'm.room.encrypted', content: {algorithm, session_id, ciphertext}}}
  }
  const push = data => devtools.send('ServiceWorker.deliverPushMessage', {origin: app, registrationId, data: JSON.stringify(data)})
  const canRead = ({sender, event: {content}}) => worker.evaluate(async given => !!await self.decryptMessage(given), {roomId, sender: sender.id, content})

  const first = await said('with a key that achat gets')
  // Who made a key can take the engine a moment longer than the key itself.
  await until('the message to be readable', () => canRead(first))
  await until('what notifications need to know', async () => (await kept('/show'))?.show === 'message' && (await kept('/rooms'))?.[roomId])
  await page.goto('about:blank')
  await until('achat to be closed', () => worker.evaluate(async () => (await self.clients.matchAll({type: 'window', includeUncontrolled: true})).length === 0))
  await push(first)
  await until('its text to count', async () => (await kept('/texts'))?.shown === 1)

  await bob.getCrypto().forceDiscardSession(roomId)
  await push(await said('with a key that comes too late'))
  const {notes, shown} = await until('a note', async () => {
    const texts = await kept('/texts')
    return texts.notes.length && texts
  })
  assert.deepEqual(notes.map(({why, windows}) => ({why, windows})), [{why: 'no key', windows: []}])
  assert.equal(shown, 1)
  step(`the key wasn’t here: ${JSON.stringify(notes[0])}`)

  assert.equal(await worker.evaluate(() => self.askAchat()), undefined, 'achat is closed')
  await page.goto(app)
  const answer = await until('achat to say how long its engine took', async () => {
    const heard = await worker.evaluate(() => self.askAchat())
    return heard?.started !== undefined && heard
  })
  assert.deepEqual(Object.keys(answer).toSorted(), ['isBusy', 'ms', 'started'], JSON.stringify(answer))
  assert.equal(answer.isBusy, false)
  step(`achat hears the service worker: ${JSON.stringify(answer)}`)
  await openSettings(page)
  const texts = page.locator('details', {hasText: 'Notifications without the text'})
  await texts.locator('summary').click()
  await texts.getByText('the key wasn’t on this device yet').waitFor()
  await texts.getByText('it’s switched off for now').waitFor()
  await texts.scrollIntoViewIfNeeded()
  await shot('settings')
  await page.goBack()
  await signOut(page)
  assert.equal(await worker.evaluate(() => caches.has('achat-room-names-v1')), false)
  step('Settings shows it, and signing out deletes it')
}
