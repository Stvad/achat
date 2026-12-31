// Notifications about reactions to one's own messages: the rule on the server, what they quote, and what's unread meanwhile.
import assert from 'node:assert/strict'
import {menuOf, openRoom, openSettings, plainText, pretendPush, receiptsIn, sendInThread, until} from './fixture.mjs'

export const everyFewHours = 'a missing notification about a reaction for some hours'

/** The usual one shows no notifications. */
export const channel = 'chromium'
const RULE = 'dev.achat.reactions'

export const prepare = async (context, about) => {
  await pretendPush(context, about)
  await context.addInitScript(() => { if (location.protocol !== 'about:' && !localStorage.getItem('achat.notifications')) localStorage.setItem('achat.notifications', '{"wanted":true}') })
}

export const run = async ({page, context, browserName, app, homeserver, alice, bob, roomId: secret, signIn, unlock, step, shot}) => {
  if (browserName !== 'chromium') return step('only where pushes can be made')
  await context.grantPermissions(['notifications'])
  const [me, BOB] = [alice.getUserId(), {id: bob.getUserId(), name: 'Bob'}]
  const matrix = async (client, method, path, body, version = 'v3') => {
    const response = await fetch(`${homeserver}/_matrix/client/${version}/${path}`, {method, headers: {Authorization: `Bearer ${client.getAccessToken()}`}, body: body && JSON.stringify(body)})
    assert.equal(response.status, 200, await response.clone().text())
    return response.json()
  }
  const rules = async () => (await matrix(alice, 'GET', 'pushrules/global/')).override
  /** The reactions that the server told of. */
  const toldIn = async id => (await matrix(alice, 'GET', 'notifications?limit=50')).notifications.filter(one => one.room_id === id && one.event.type === 'm.reaction').map(({event}) => event.content['m.relates_to'].key)

  const {room_id: lake} = await alice.createRoom({name: 'Lake house', invite: [bob.getUserId()]})
  const {room_id: quiet} = await alice.createRoom({name: 'Work', invite: [bob.getUserId()]})
  for (const id of [lake, quiet]) await bob.joinRoom(id)
  await matrix(alice, 'PUT', `pushrules/global/override/${encodeURIComponent(quiet)}`, {actions: [], conditions: [{kind: 'event_match', key: 'room_id', pattern: quiet}]})
  await page.goto(app)
  await signIn()
  await unlock()
  await until('the rule', async () => (await rules()).some(({rule_id: id, actions}) => id === RULE && actions.includes('notify')))
  const ids = (await rules()).map(({rule_id: id}) => id)
  assert.ok(ids.indexOf(quiet) < ids.indexOf(RULE), 'a muted room comes first')
  step('achat asks the server to notify about reactions, except in muted rooms')

  const [mine, bobs, atWork, sealed] = [
    (await (await plainText(alice, lake, 'I bring the bout')).json()).event_id, (await (await plainText(bob, lake, 'Who else comes?')).json()).event_id,
    (await (await plainText(alice, quiet, 'Done')).json()).event_id, (await alice.sendTextMessage(secret, 'nobody knows')).event_id,
  ]
  await matrix(alice, 'PUT', `rooms/${encodeURIComponent(lake)}/send/m.room.message/edit`, {
    msgtype: 'm.text', body: '* I bring the boat', 'm.new_content': {msgtype: 'm.text', body: 'I bring the boat'}, 'm.relates_to': {rel_type: 'm.replace', event_id: mine}})
  const {event_id: reply} = await sendInThread(alice, lake, bobs, 'Carol does')
  await openRoom(page, /Lake house/)
  await page.getByText('I bring the boat').first().waitFor()
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await page.getByRole('link', {name: /Secret plans.*nobody knows/s}).waitFor()
  await until('what notifications need to know', () => page.evaluate(async id => (await (await (await self.keptForNotifications.open()).match('/rooms'))?.json())?.[id]?.encrypted === false, lake))

  const devtools = await context.newCDPSession(page)
  const registered = new Promise(resolve => devtools.on('ServiceWorker.workerVersionUpdated', ({versions}) => {
    const active = versions.find(({status}) => status === 'activated')
    if (active) resolve(active.registrationId)
  }))
  await devtools.send('ServiceWorker.enable')
  const registrationId = await registered
  const [worker] = context.serviceWorkers()
  // Chromium forgets a notification if it's asked for all of them just while it shows that one.
  await worker.evaluate(() => {
    const show = self.registration.showNotification.bind(self.registration)
    self.shown = 0
    self.registration.showNotification = async (...given) => {
      await show(...given)
      self.shown++
    }
  })
  const untilShown = count => until(`${count} to have been shown`, () => worker.evaluate(count => self.shown >= count, count))
  const shown = () => worker.evaluate(async () => (await self.registration.getNotifications()).filter(({tag}) => tag.includes(' reactions ')).map(({title, body}) => [title, body]).sort(([a], [b]) => (a < b ? -1 : 1)))

  /** Bob reacts, and what the homeserver and our gateway would make of it arrives (worker/matrixPush.ts). */
  const react = async (id, about, key, {to = me, isPushed = true} = {}) => {
    const {event_id: eventId} = await matrix(bob, 'PUT', `rooms/${encodeURIComponent(id)}/send/m.reaction/${crypto.randomUUID()}`, {'m.relates_to': {rel_type: 'm.annotation', event_id: about, key}, 'dev.achat.reacts_to': to})
    if (isPushed) await devtools.send('ServiceWorker.deliverPushMessage', {origin: app, registrationId, data: JSON.stringify({
      type: 'message', roomId: id, eventId, unread: 1, sender: BOB, event: {type: 'm.reaction', content: {'m.relates_to': {event_id: about, key}, 'dev.achat.reacts_to': to}}})})
    return eventId
  }
  // On the screen isn't on the device yet.
  for (const [roomId, eventId, words] of [[lake, mine, 'the boat'], [secret, sealed, 'nobody knows']]) {
    await until(`“${words}” to be kept`, () => worker.evaluate(async given => JSON.stringify(await self.keptMessage(given)), {roomId, eventId, sender: me, mayBePlain: roomId === lake}).then(kept => kept?.includes(words)))
  }
  await page.goto('about:blank')
  await until('achat to be closed', () => worker.evaluate(async () => (await self.clients.matchAll({type: 'window', includeUncontrolled: true})).length === 0))
  await react(lake, mine, '👍')
  await react(secret, sealed, '🎉')
  await react(quiet, atWork, '🤫', {isPushed: false})
  await react(lake, bobs, '👀', {to: bob.getUserId(), isPushed: false})
  await untilShown(2)
  assert.deepEqual(await shown(), [['Lake house', 'Bob reacted 👍\n“I bring the boat”'], ['Secret plans', 'Bob reacted 🎉\n“nobody knows”']])
  step('they say who reacted, with what, and to which message, as it reads now, encrypted or not')

  await until('the server to have told of them', async () => (await toldIn(lake)).length && (await toldIn(secret)).length)
  assert.deepEqual([await toldIn(lake), await toldIn(quiet)], [['👍'], []])
  await react(lake, reply, '❤️')
  await untilShown(3)
  assert.equal((await shown()).length, 3)
  await page.goto(app)
  const badge = name => page.getByRole('link', {name}).locator('.badge')
  const {event_id: last} = await (await plainText(bob, lake, 'See you there')).json()
  await page.getByRole('link', {name: /Lake house.*See you there/s}).waitFor()
  await until('only the message to count', async () => await badge(/Lake house/).count() === 1 && /^1\b/.test(await badge(/Lake house/).innerText()))
  await until('the reaction not to count', async () => await badge(/Secret plans/).count() === 0)
  step('the room list counts messages, not reactions')

  await openRoom(page, /Lake house/)
  await until('those about this room to go', async () => (await shown()).every(([title]) => title !== 'Lake house'))
  assert.deepEqual((await shown()).map(([title]) => title), ['Secret plans'], 'the one about another room stays')
  await until('the message to count as read', async () => me in ((await receiptsIn(alice, lake))[last]?.['m.read'] ?? {}))
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await until('nothing to be unread', async () => await badge(/Lake house/).count() === 0)
  // The engine counts it in the room, where reading doesn't take it away.
  await react(lake, reply, '🥳', {isPushed: false})
  await until('the server to have told of it', async () => (await toldIn(lake)).includes('🥳'))
  await bob.sendTextMessage(secret, 'something else')
  await page.getByRole('link', {name: /Secret plans.*something else/s}).waitFor()
  await until('that not to count either', async () => await badge(/Lake house/).count() === 0)
  step('looking at the room takes them down, also those in its threads')

  // Offline at first, because the engine's queue has to keep what says whose message it is.
  const whom = async id => (await matrix(bob, 'GET', `rooms/${encodeURIComponent(lake)}/relations/${encodeURIComponent(id)}/m.annotation`, undefined, 'v1')).chunk.filter(({sender}) => sender === me).map(({content}) => content['dev.achat.reacts_to'])
  await openRoom(page, /Lake house/)
  const reactTo = async text => (await menuOf(page, text)).getByRole('button', {name: 'React with ❤️'}).click()
  await context.setOffline(true)
  await reactTo('See you there')
  await page.locator('.message', {hasText: 'See you there'}).getByRole('button', {name: /^❤️ 1/}).waitFor()
  assert.deepEqual(await whom(last), [])
  await context.setOffline(false)
  await until('Bob to get it', async () => (await whom(last)).length)
  assert.deepEqual(await whom(last), [bob.getUserId()])
  await reactTo('I bring the boat')
  await until('the one to her own', async () => (await whom(mine)).length)
  assert.deepEqual(await whom(mine), [undefined])
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  step('a reaction that achat sends says whose message it’s for, also after waiting for a connection')

  const settings = await openSettings(page)
  const box = settings.getByRole('checkbox', {name: 'Reactions to your messages'})
  assert.ok(await box.isChecked())
  await box.scrollIntoViewIfNeeded()
  await shot('settings')
  await box.click()
  const ours = async () => (await rules()).find(({rule_id: id}) => id === RULE)
  await until('the server to hear of it', async () => (await ours()).enabled === false)
  await page.reload()
  await box.waitFor()
  await until('the switch to know', async () => await box.isEnabled() && !await box.isChecked())
  assert.equal((await ours()).enabled, false, 'also after achat has started again')
  await box.click()
  await until('the switch to be on', () => box.isChecked())
  assert.equal(await settings.getByRole('alert').count(), 0)
  await until('it to be on again', async () => (await ours()).enabled && (await ours()).actions.includes('notify'))
  step('a switch in Settings turns them off for all devices, and on again')
}
