// A reminder about a photo has a small picture of it, also where the photo itself was never loaded. Nobody asks the server for the photo then: that could tell
// it what the reminder is about.
import assert from 'node:assert/strict'
import {keysInBackup, openRoom, pressLong, signOut, sky, until, uploadEncrypted} from './fixture.mjs'

export const everyFewHours = 'that it holds no address, and nothing its sender hid, has fast tests (reminderPictures.test.ts)'

export const run = async ({page, app, gate, alice, bob, roomId, signIn, unlock, step, shot}) => {
  await bob.setDisplayName('Bea')
  const [lake, secret] = await Promise.all([60, 200].map(async hue => uploadEncrypted(bob, await sky(page, hue))))
  const info = {w: 400, h: 300, mimetype: 'image/png', size: 40_000}
  const send = content => bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.image', info, ...content})
  await send({body: 'The lake', filename: 'lake.png', file: lake})
  await send({body: 'The present', filename: 'present.png', file: secret, 'page.codeberg.everypizza.msc4193.spoiler': true})
  await keysInBackup(alice, 1)
  let fetched = 0
  gate.meddle = ({method, path}) => { if (method === 'GET' && /\/media\/.*(download|thumbnail)/.test(path)) fetched++ }

  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const messageOf = text => page.locator('.message', {hasText: text})
  await until('the photo', () => messageOf('The lake').locator('img').evaluateAll(all => all.some(({complete, naturalWidth}) => complete && naturalWidth > 0)))
  const panel = page.getByRole('region', {name: 'Remind me'})
  for (const text of ['The lake', 'The present']) {
    await (await pressLong(page, messageOf(text).getByText(text, {exact: true}).first())).getByRole('button', {name: 'Remind me'}).click()
    await panel.getByRole('button', {name: /In an hour/}).click()
    await panel.waitFor({state: 'detached'})
    await messageOf(text).getByRole('link', {name: /⏰/}).waitFor()
  }
  const all = page.getByRole('region', {name: 'Reminders'})
  const itemOf = text => all.getByRole('listitem').filter({hasText: text})
  const look = async () => {
    await page.evaluate(() => { location.hash = '#/screen/reminders' })
    await itemOf('The present').waitFor()
    const picture = itemOf('The lake').locator('.tiny-picture img')
    await until('its picture', () => picture.evaluateAll(all => all.length === 1 && all[0].complete && all[0].naturalWidth === 64 && !all[0].getAnimations().length))
    const [red, green, blue] = await picture.evaluate(image => {
      const context = Object.assign(document.createElement('canvas'), {width: 64, height: 64}).getContext('2d')
      context.drawImage(image, 0, 0)
      return [...context.getImageData(4, 4, 1, 1).data]
    })
    assert.ok(red > blue + 40 && green > blue + 40, `the sky in it is yellow, not ${[red, green, blue]}`)
    assert.equal(await itemOf('The present').locator('.tiny-picture').count(), 0, 'its sender hid it')
  }
  await look()
  await shot('all')
  step('a reminder about a photo shows a small picture of it, unless its sender hid it')

  await page.evaluate(() => { location.hash = '#/' })
  await signOut(page)
  fetched = 0
  await signIn()
  await unlock()
  await look()
  assert.equal(fetched, 0, 'the server was asked for a file')
  step('so it does on a new device, which asks the server for no photo')
}
