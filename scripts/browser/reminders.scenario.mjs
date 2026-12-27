// Being reminded of a message: setting it, what the server can see, and dealing with it when it's due.
import assert from 'node:assert/strict'
import {inConversation, menuOf, openRoom, openSettings, PASSWORD, signOut, until} from './fixture.mjs'

export const run = async ({page, app, homeserver, alice, bob, roomId, signIn, unlock, step, shot, answerPush, gate}) => {
  // What the server has for Alice's account.
  const onServer = async () => {
    const response = await fetch(`${homeserver}/_matrix/client/v3/user/${encodeURIComponent(alice.getUserId())}/account_data/dev.achat.reminders`,
      {headers: {authorization: `Bearer ${alice.getAccessToken()}`}})
    return response.ok ? response.text() : null
  }
  const seeInSettings = async () => {
    await (await openSettings(page)).getByText('1 reminder').waitFor()
    await page.getByRole('link', {name: 'Back to rooms'}).click()
  }
  await page.clock.install()
  await page.goto(app)
  await signIn()
  await openRoom(page, /Secret plans/)
  const {event_id: eventId} = await bob.sendTextMessage(roomId, 'can you bring the tickets?')
  await inConversation(page, 'can you bring the tickets?').waitFor()

  const panel = page.getByRole('region', {name: 'Remind me'})
  const askToBeReminded = async () => (await menuOf(page, 'can you bring the tickets?')).getByRole('button', {name: 'Remind me'}).click()
  await askToBeReminded()
  await panel.getByRole('button', {name: /In an hour/}).click()
  await panel.getByRole('alert').getByText(/Enter your recovery key first/).waitFor()
  assert.equal(await onServer(), null, 'nothing may be saved that the server could read')
  step('without the recovery key it says what to do')

  await page.getByRole('button', {name: 'Back to the conversation'}).click()
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await unlock()
  await openRoom(page, /Secret plans/)
  await askToBeReminded()
  await panel.waitFor()
  await shot('choices')
  await panel.getByRole('button', {name: /In an hour/}).click()
  await page.locator('.message', {hasText: 'can you bring the tickets?'}).getByRole('link', {name: /⏰/}).waitFor()
  await panel.waitFor({state: 'detached'}) // back to the conversation
  await shot('set')
  const saved = await until('the reminder to be saved', onServer)
  assert.ok(!saved.includes(roomId) && !saved.includes(eventId) && !/reminders|revision/.test(saved), `the server can read it: ${saved}`)
  step('a reminder is set, and the server can’t read which message it’s about')

  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await seeInSettings()
  await page.reload()
  await seeInSettings()
  await signOut(page)
  await signIn()
  await unlock()
  await seeInSettings()
  step('it’s still there after a restart, and on a new device')

  const due = page.getByRole('complementary', {name: 'Reminder'})
  assert.equal(await due.count(), 0)
  await page.clock.fastForward('01:01:00')
  await due.getByText('can you bring the tickets?').waitFor()
  await shot('due')
  await due.getByRole('link', {name: /can you bring/}).click()
  await inConversation(page, 'can you bring the tickets?').waitFor()
  const dueInRoom = page.getByRole('main').getByRole('complementary', {name: 'Reminder'})
  await dueInRoom.waitFor()
  await shot('due-in-room')
  await until('it to take taps', () => dueInRoom.evaluate(banner => !banner.parentElement.hasAttribute('data-settling')))
  // While what's in there takes no taps, after something in it came or went, they must not reach the conversation behind it.
  assert.deepEqual(await dueInRoom.evaluate(banner => {
    const holder = banner.parentElement
    const [button, {left, top, width, height}] = [banner.querySelector('button'), banner.getBoundingClientRect()]
    const spot = button.getBoundingClientRect()
    const at = (x, y) => document.elementFromPoint(x, y)
    const before = button.contains(at(spot.x + spot.width / 2, spot.y + spot.height / 2))
    holder.setAttribute('data-settling', '')
    const during = [at(spot.x + spot.width / 2, spot.y + spot.height / 2), at(left + width / 2, top + height / 2)].map(hit => hit === banner)
    holder.removeAttribute('data-settling')
    return [before, ...during]
  }), [true, true, true])
  step('when it’s due it shows, and leads to the message')

  await dueInRoom.getByRole('button', {name: 'Change time'}).click()
  await shot('change-time')
  await page.getByRole('dialog').getByRole('button', {name: /In 3 hours/}).click()
  await dueInRoom.waitFor({state: 'detached'})
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  const settings = await openSettings(page)
  await settings.getByText('1 reminder').waitFor()
  await shot('settings')
  await settings.getByRole('link', {name: 'Show'}).click()
  const all = page.getByRole('region', {name: 'Reminders'})
  await all.getByText('can you bring the tickets?').waitFor()
  await shot('all')
  await all.getByRole('button', {name: 'Remove'}).click()
  await all.getByText(/No reminders/).waitFor()
  step('it can be moved and removed')

  // Alice's phone, and Element beside it. Notifications are off on the page.
  const matrix = async (method, path, body, token = alice.getAccessToken()) =>
    (await fetch(`${homeserver}/_matrix/client/v3/${path}`, {method, headers: {authorization: `Bearer ${token}`}, body: JSON.stringify(body)})).json()
  const password = {type: 'm.login.password', identifier: {type: 'm.id.user', user: alice.getUserId()}, password: PASSWORD}
  const phone = await matrix('POST', 'login', password)
  const addPusher = (app_id, pushkey, token) => matrix('POST', 'pushers/set', {
    kind: 'http', app_id, pushkey, app_display_name: 'x', device_display_name: 'x', lang: 'en', append: false, data: {url: 'https://push.example/_matrix/push/v1/notify'},
  }, token)
  await addPusher('im.vector.app', 'element-key')
  await addPusher('dev.achat.web', 'phone-key', phone.access_token)
  const told = []
  answerPush((path, body) => {
    told.push({path, ...body})
    return {devices: ['phone-key']}
  })
  // It looks before it tells our server anything, and again after that.
  let looked = 0
  gate.meddle = ({method, path}) => (method === 'GET' && /\/pushers$/.test(path) ? {before: () => { looked++ }} : null)
  await page.reload()
  await until('the page to look twice who is to be woken', () => looked === 2)
  gate.meddle = null
  const {list} = told[0]
  assert.deepEqual([told[0].path, told[0].reminders, 'subscription' in told[0]], ['reminders/sync', [], false])
  assert.ok(told.every(({path}) => path === 'reminders/sync'), 'the phone is still signed in')
  const {session} = await matrix('DELETE', `devices/${phone.device_id}`, {})
  await matrix('DELETE', `devices/${phone.device_id}`, {auth: {...password, session}})
  await page.reload()
  assert.deepEqual(await until('the phone to be forgotten', () => told.find(({path}) => path === 'reminders/forget')), {path: 'reminders/forget', list, key: 'phone-key'})
  assert.ok(!JSON.stringify(told).includes('element-key'))
  step('a phone that was signed out from elsewhere no longer rings, and nothing is said of other apps')
}
