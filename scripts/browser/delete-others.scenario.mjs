// Deleting what others wrote: only for who may, and never without saying whose message it is.
import assert from 'node:assert/strict'
import {encryption, inConversation, menuOf, openRoom, until} from './fixture.mjs'

export const run = async ({page, app, gate, alice, bob, roomId, signIn, unlock, step, shot}) => {
  const [aliceId, bobId] = [alice.getUserId(), bob.getUserId()]
  const remove = menu => menu.getByRole('button', {name: 'Delete for everyone'})
  /** Presses it and answers what it asks. Resolves to the question. */
  const press = async (text, yes) => {
    const asked = new Promise(resolve => page.once('dialog', async dialog => {
      resolve(dialog.message())
      await (yes ? dialog.accept() : dialog.dismiss())
    }))
    await remove(await menuOf(page, text)).click()
    return asked
  }
  const close = async () => {
    await page.keyboard.press('Escape')
    await page.getByRole('dialog').waitFor({state: 'detached'})
  }

  await page.goto(app)
  await signIn()
  await unlock()

  // Alice made this room.
  await openRoom(page, /Secret plans/)
  const {event_id: rude} = await bob.sendTextMessage(roomId, 'something rude')
  await inConversation(page, 'something rude').waitFor()
  await remove(await menuOf(page, 'something rude')).waitFor()
  for (const colorScheme of ['light', 'dark']) {
    await page.emulateMedia({colorScheme})
    for (const [width, height] of [[390, 844], [1280, 800]]) {
      await page.setViewportSize({width, height})
      await shot(`menu-${width}-${colorScheme}`)
    }
  }
  await page.emulateMedia({colorScheme: 'light'})
  await page.setViewportSize({width: 390, height: 844})
  await close()
  const question = await press('something rude', false)
  assert.ok(question.startsWith('Delete the message from ') && question.includes(`(${bobId})`), question)
  await page.getByRole('dialog').waitFor({state: 'detached'})
  assert.equal(await page.locator('.bubble', {hasText: 'something rude'}).count(), 1, 'a No deletes nothing')
  gate.meddle = ({path}) => (path.includes('/redact/') ? {status: 403, json: {errcode: 'M_FORBIDDEN', error: 'Not allowed'}} : undefined)
  await press('something rude', true)
  await page.getByRole('dialog').getByRole('alert').getByText('The server refused to delete this message.').waitFor()
  await shot('refused')
  gate.meddle = null
  await close()
  assert.equal(await page.locator('.bubble', {hasText: 'something rude'}).count(), 1, 'it’s still there')
  step('who can’t delete it after all is told so')
  await press('something rude', true)
  await page.locator('.bubble', {hasText: 'something rude'}).waitFor({state: 'detached'})
  await until('it to be gone for Bob', () => bob.getRoom(roomId).findEventById(rude)?.isRedacted())
  step('an admin can delete what somebody else wrote, after saying yes to whose it is')

  const {event_id: offline} = await bob.sendTextMessage(roomId, 'something else')
  await inConversation(page, 'something else').waitFor()
  await page.context().setOffline(true)
  await press('something else', true)
  await page.locator('.bubble', {hasText: 'something else'}).waitFor({state: 'detached'})
  assert(!bob.getRoom(roomId).findEventById(offline).isRedacted())
  await page.context().setOffline(false)
  await until('it to be gone for Bob, too', () => bob.getRoom(roomId).findEventById(offline).isRedacted(), 60_000)
  step('without a connection it’s deleted as soon as there’s one')

  const {room_id: garden} = await bob.createRoom({name: 'Garden', invite: [aliceId], initial_state: [encryption]})
  await alice.joinRoom(garden)
  await bob.sendTextMessage(garden, 'who waters the tomatoes?')
  await page.goto(`${app}/#/`)
  await openRoom(page, /Garden/)
  await inConversation(page, 'who waters the tomatoes?').waitFor()
  const offers = async () => {
    const menu = await menuOf(page, 'who waters the tomatoes?')
    await menu.getByRole('button', {name: 'Reply', exact: true}).waitFor()
    const isOffered = await remove(menu).count() === 1
    await close()
    return isOffered
  }
  assert.equal(await offers(), false, 'not for everybody')
  await bob.setPowerLevel(garden, aliceId, 50)
  await until('a moderator to be offered it', offers)
  await bob.setPowerLevel(garden, aliceId, 0)
  await until('that to end with the role', async () => !(await offers()))
  step('it’s offered as long as the room lets you, and only then')
}
