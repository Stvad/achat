// Deleting what others wrote: only for who may, and never without saying whose message it is.
import assert from 'node:assert/strict'
import {encryption, eventsIn, inConversation, menuOf, openRoom, until} from './fixture.mjs'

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
  await page.getByRole('alert').getByText('The server wouldn’t delete the message').waitFor()
  await inConversation(page, 'something rude').waitFor()
  await shot('refused')

  let answer
  const answered = new Promise(resolve => { answer = resolve })
  gate.meddle = async ({path}) => {
    if (!path.includes('/redact/')) return
    await answered
    return {status: 400, json: {errcode: 'M_UNKNOWN', error: 'No'}}
  }
  await page.getByRole('alert').waitFor({state: 'detached'})
  await press('something rude', true)
  await page.locator('.bubble', {hasText: 'something rude'}).waitFor({state: 'detached'})
  await page.goto(`${app}/#/`)
  answer()
  await page.getByRole('alert').getByText('The server wouldn’t delete a message in “Secret plans”').waitFor()
  gate.meddle = null
  await openRoom(page, /Secret plans/)
  await inConversation(page, 'something rude').waitFor()
  step('who can’t delete it after all is told so')
  await press('something rude', true)
  await page.locator('.bubble', {hasText: 'something rude'}).waitFor({state: 'detached'})
  await until('it to be gone for Bob', () => bob.getRoom(roomId).findEventById(rude)?.isRedacted())
  step('an admin can delete what somebody else wrote, after saying yes to whose it is')

  const {event_id: taken} = await bob.sendTextMessage(roomId, 'never mind')
  await inConversation(page, 'never mind').waitFor()
  let isRefused = false
  gate.meddle = async ({path}) => {
    if (!path.includes('/redact/')) return
    gate.meddle = null
    await bob.redactEvent(roomId, taken)
    await bob.sendTextMessage(roomId, 'I took it back')
    await inConversation(page, 'I took it back').waitFor()
    isRefused = true
    return {status: 403, json: {errcode: 'M_FORBIDDEN', error: 'Not allowed'}}
  }
  await page.getByRole('alert').waitFor({state: 'detached'}) // the last one's
  await press('never mind', true)
  await until('the server to refuse', () => isRefused)
  await page.getByRole('textbox', {name: 'Message'}).fill('all right')
  await page.getByRole('button', {name: 'Send', exact: true}).click()
  await until('Bob to hear of it', () => eventsIn(bob, roomId).some(event => event.getContent().body === 'all right'))
  assert.equal(await page.getByRole('alert').count(), 0)
  assert.equal(await inConversation(page, 'never mind').count(), 0)
  step('nothing is said if whoever wrote it has deleted it meanwhile')

  const {event_id: offline} = await bob.sendTextMessage(roomId, 'something else')
  await inConversation(page, 'something else').waitFor()
  await page.context().setOffline(true)
  await press('something else', true)
  await page.locator('.bubble', {hasText: 'something else'}).waitFor({state: 'detached'})
  assert(!bob.getRoom(roomId).findEventById(offline).isRedacted())
  await page.context().setOffline(false)
  await until('it to be gone for Bob, too', () => bob.getRoom(roomId).findEventById(offline).isRedacted(), 60_000)
  step('without a connection it’s deleted as soon as there’s one')

  const box = page.getByRole('textbox', {name: 'Message'})
  const send = page.getByRole('button', {name: 'Send', exact: true})
  await box.fill('at 7')
  await send.click()
  await page.locator('.message[data-status=sent]', {hasText: 'at 7'}).waitFor()
  await (await menuOf(page, 'at 7')).getByRole('button', {name: 'Edit'}).click()
  await box.fill('at 8')
  await send.click()
  const isEdit = event => event.getSender() === aliceId && event.getWireContent()['m.relates_to']?.rel_type === 'm.replace'
  const edit = await until('Bob to get the edit', () => eventsIn(bob, roomId).find(isEdit)?.getId())
  await press('at 8', true)
  await page.locator('.bubble', {hasText: 'at 8'}).waitFor({state: 'detached'})
  await until('nothing of the edit to be left on the server', async () => Object.keys((await bob.fetchRoomEvent(roomId, edit)).content).length === 0)
  step('what it was edited to goes with it')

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
