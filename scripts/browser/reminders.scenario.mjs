// Being reminded of a message: setting it, what the server can see, and dealing with it when it's due.
import assert from 'node:assert/strict'
import {menuOf, openRoom, openSettings, signOut, until} from './fixture.mjs'

export const run = async ({page, app, homeserver, alice, bob, roomId, signIn, unlock, step, shot}) => {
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
  await page.getByRole('main').getByRole('listitem').getByText('can you bring the tickets?').waitFor()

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
  await page.getByRole('main').getByRole('listitem').getByText('can you bring the tickets?').waitFor()
  const dueInRoom = page.getByRole('main').getByRole('complementary', {name: 'Reminder'})
  await dueInRoom.waitFor()
  await shot('due-in-room')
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
}
