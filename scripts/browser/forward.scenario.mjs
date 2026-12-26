// Passing on a picture to another conversation.
import assert from 'node:assert/strict'
import {encryption, openRoom, pressLong, until} from './fixture.mjs'
import {jpeg as fromParis} from '../../src/chat/photos.testing.ts'

const drawn = page => page.evaluate(() => {
  const canvas = Object.assign(document.createElement('canvas'), {width: 800, height: 600})
  const context = canvas.getContext('2d')
  const sky = context.createLinearGradient(0, 0, 800, 600)
  sky.addColorStop(0, 'skyblue')
  sky.addColorStop(1, 'darkgreen')
  context.fillStyle = sky
  context.fillRect(0, 0, 800, 600)
  return canvas.toDataURL('image/jpeg').split(',')[1]
}).then(base64 => Buffer.from(base64, 'base64'))

export const run = async ({page, app, alice, bob, roomId, signIn, unlock, step, shot}) => {
  const {room_id: otherId} = await alice.createRoom({name: 'Family', invite: [bob.getUserId()], initial_state: [encryption]})
  await bob.joinRoom(otherId)
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const send = async (name, bytes, mimetype, more = {}) => {
    const {content_uri: url} = await bob.uploadContent(bytes, {type: 'image/jpeg', name})
    await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.image', body: 'words of a friend', filename: name, url, info: {w: 800, h: 600, size: bytes.length, mimetype}, ...more})
  }
  await send('lake.jpg', await drawn(page), 'image/jpeg')
  const panel = page.getByRole('region', {name: 'Forward to'})
  const staging = page.getByRole('dialog', {name: 'Send files'})
  const received = () => bob.getRoom(otherId).getLiveTimeline().getEvents().map(e => e.getContent()).filter(({msgtype}) => msgtype === 'm.image')
  const photo = page.locator('.message .photo')
  await until('the picture', () => photo.locator('img').evaluate(image => image.naturalWidth > 0).catch(() => false))

  const menu = await pressLong(page, photo)
  await shot('menu')
  await menu.getByRole('button', {name: 'Forward', exact: true}).click()
  await panel.getByLabel('Find a conversation').waitFor()
  await shot('forward-to')
  await panel.getByRole('button', {name: /Family/}).click()
  await staging.getByRole('img', {name: 'lake.jpg'}).waitFor()
  await shot('ready')
  assert.equal(await staging.getByLabel('Caption').inputValue(), '')
  assert.equal(received().length, 0, 'nothing may go out without asking')
  await staging.getByRole('button', {name: 'Send', exact: true}).click()
  const [passedOn] = await until('Bob to get it there', () => received().length === 1 && received())
  assert.deepEqual([passedOn.body, passedOn.info.w, passedOn.info.h], ['lake.jpg', 800, 600])
  assert.ok(passedOn.file.key, 'it must be encrypted for the other conversation')
  await staging.waitFor({state: 'hidden'})
  await page.goBack()
  await page.getByRole('heading', {name: 'Secret plans'}).waitFor()
  await panel.waitFor({state: 'detached'})
  step('a picture can be forwarded from its menu, and going back leads to where it was')

  await send('from Paris', Buffer.from(fromParis)) // some apps say neither type nor extension
  await until('the second picture', async () => await photo.count() === 2)
  await photo.first().click()
  await page.locator('.viewer .stage img').waitFor()
  await shot('viewer')
  await page.locator('.viewer').getByRole('button', {name: 'Forward'}).click()
  await panel.getByRole('button', {name: /Family/}).click()
  await staging.getByRole('img', {name: 'lake.jpg'}).waitFor()
  await staging.getByRole('button', {name: 'Cancel'}).click()
  await staging.waitFor({state: 'hidden'})
  assert.equal(received().length, 1)
  await page.goBack()
  await page.locator('.viewer').waitFor()
  await page.goBack()
  step('and from the viewer, where cancelling sends nothing')

  await (await pressLong(page, photo.nth(1))).getByRole('button', {name: 'Forward', exact: true}).click()
  await panel.getByRole('button', {name: /Family/}).click()
  await staging.getByRole('checkbox', {name: /Include where it was taken/}).waitFor()
  step('a forwarded photo gets the same question about its place')
  await staging.getByRole('button', {name: 'Cancel'}).click()
  await staging.waitFor({state: 'hidden'})

  const {event_id: threadId} = await bob.sendTextMessage(roomId, 'more pictures')
  await send('hill.jpg', await drawn(page), 'image/jpeg', {'m.relates_to': {rel_type: 'm.thread', event_id: threadId, is_falling_back: true, 'm.in_reply_to': {event_id: threadId}}})
  await page.evaluate(ids => { location.hash = `#/room/${ids.map(encodeURIComponent).join('/thread/')}` }, [roomId, threadId])
  const thread = page.getByRole('region', {name: 'Thread', exact: true})
  await (await pressLong(page, thread.locator('.photo'))).getByRole('button', {name: 'Forward', exact: true}).click()
  await panel.getByRole('button', {name: /Family/}).click()
  await staging.getByRole('img', {name: 'hill.jpg'}).waitFor()
  await staging.getByRole('button', {name: 'Send', exact: true}).click()
  await until('Bob to get it there', () => received().length === 2)
  const wire = bob.getRoom(otherId).getLiveTimeline().getEvents().at(-1).getWireContent()
  assert.equal(wire['m.relates_to'], undefined)
  await page.goBack()
  await thread.locator('.photo').waitFor()
  await panel.waitFor({state: 'detached'})
  step('one from a thread goes to the other conversation itself, and going back leads to the thread')
}
