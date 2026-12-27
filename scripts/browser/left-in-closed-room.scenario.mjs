// What can't get to anybody any more because the room was closed for a newer one just then: nothing of it is lost without a word.
import assert from 'node:assert/strict'
import {chooseFiles, encryption, hold, inConversation, openRoom, until} from './fixture.mjs'

export const run = async ({page, context, app, gate, alice, bob, roomId, signIn, unlock, step, shot}) => {
  const aliceId = alice.getUserId()
  const main = page.getByRole('main')
  const messageBox = main.getByLabel('Message', {exact: true})
  const notice = main.locator('.replaced')
  const told = main.locator('.unsent')
  const row = name => page.getByRole('navigation').getByRole('link', {name})
  const toList = () => page.goto(`${app}/#/`)
  const newRoom = async (name, over = {}) => (await bob.createRoom({name, invite: [aliceId], initial_state: [encryption], ...over})).room_id
  /** Bob's, or whoever may. The new one says that it goes on from this one. */
  const close = async (who, id, name) => {
    const next = await newRoom(name, {creation_content: {predecessor: {room_id: id, event_id: '$the-last-one'}}})
    await who.sendStateEvent(id, 'm.room.tombstone', {body: 'This room has been replaced', replacement_room: next}, '')
    return next
  }
  const says = (id, body) => bob.getRoom(id)?.getLiveTimeline().getEvents().some(event => event.getContent().body === body)
  const pictures = async label => {
    for (const colorScheme of ['light', 'dark']) {
      await page.emulateMedia({colorScheme})
      for (const [width, height] of [[390, 844], [1280, 800]]) {
        await page.setViewportSize({width, height})
        await shot(`${label}-${width}-${colorScheme}`)
      }
    }
    await page.emulateMedia({colorScheme: 'light'})
    await page.setViewportSize({width: 390, height: 844})
  }

  await page.goto(app)
  await signIn()
  await unlock()

  // Alice made this room, so the server takes whatever she writes there, also once it's closed.
  await openRoom(page, /Secret plans/)
  await inConversation(page, 'written before achat existed').waitFor()
  await context.setOffline(true)
  for (const words of ['see you at eight', 'bring the cake']) {
    await messageBox.fill(words)
    await page.getByRole('button', {name: 'Send'}).click()
    await inConversation(page, words).waitFor()
  }
  await toList()
  const next = await close(alice, roomId, 'Secret plans')
  await alice.joinRoom(next) // on another device
  await context.setOffline(false)
  await until('Bob to have what nobody looks for any more', () => says(roomId, 'bring the cake'))
  await row(/Secret plans.*You wrote here after it was closed/s).waitFor()
  await shot('too-late-list')
  await row(/You wrote here/).click()
  await told.getByText('“see you at eight” was sent after this chat was closed, so maybe nobody reads it. So was one more.').waitFor()
  await pictures('too-late')
  await told.getByRole('button', {name: 'Keep as a draft'}).click()
  await notice.getByText('see you at eight').waitFor()
  await told.getByText('“bring the cake” was sent').waitFor()
  await told.getByRole('button', {name: 'Leave it'}).click()
  await told.waitFor({state: 'detached'})
  // To the engine, a change is the latest message, and it's from after the closing.
  const cake = bob.getRoom(roomId).getLiveTimeline().getEvents().find(event => event.getContent().body === 'bring the cake')
  const [msgtype, body] = ['m.text', 'bring the big cake']
  await alice.sendEvent(roomId, 'm.room.message', {msgtype, body: `* ${body}`, 'm.new_content': {msgtype, body}, 'm.relates_to': {rel_type: 'm.replace', event_id: cake.getId()}})
  await inConversation(page, body).waitFor()
  await notice.getByRole('button', {name: 'Open'}).click()
  await messageBox.waitFor()
  assert.equal(await messageBox.inputValue(), 'see you at eight')
  await page.getByRole('button', {name: 'Send'}).click()
  await until('Bob to read it in the new room', () => says(next, 'see you at eight'))
  await page.reload()
  await messageBox.waitFor()
  await toList()
  await until('only the new room in the list', async () => await row(/Secret plans/).count() === 1)
  step('what waited for a connection and got into a closed room is told of, and can go along to the new one')

  const lake = await newRoom('Lake house')
  await alice.joinRoom(lake)
  await row(/Lake house/).click()
  await messageBox.waitFor()
  const letSend = hold(gate, 'sendsHeld')
  await chooseFiles(page, 'public/icon-192.png', 'Photos and videos')
  const sheet = page.getByRole('dialog', {name: 'Send files'})
  await sheet.getByLabel('Caption').fill('look at this')
  await sheet.getByRole('button', {name: 'Send', exact: true}).click()
  await sheet.waitFor({state: 'detached'})
  // Closing alone keeps nobody from writing there. Element also asks for more rights.
  const rights = await bob.getStateEvent(lake, 'm.room.power_levels', '')
  await bob.sendStateEvent(lake, 'm.room.power_levels', {...rights, events_default: 50}, '')
  const pier = await close(bob, lake, 'Lake house')
  await notice.waitFor()
  letSend()
  await told.getByText('“icon-192.png” wasn’t sent').waitFor()
  await page.reload() // the engine still has it then
  await told.getByText('“icon-192.png” wasn’t sent').waitFor()
  await pictures('photo')
  await told.getByRole('button', {name: 'Keep as a draft'}).click()
  await told.waitFor({state: 'detached'})
  await notice.getByText('Files or a recording of yours wait here').waitFor()
  await notice.getByRole('button', {name: 'Join'}).click()
  await sheet.waitFor()
  assert.equal(await sheet.getByLabel('Caption').inputValue(), 'look at this')
  await sheet.getByRole('button', {name: 'Send', exact: true}).click()
  await until('Bob to get it', () => says(pier, 'look at this'))
  step('a photo that a closed room refused goes along, too')
}
