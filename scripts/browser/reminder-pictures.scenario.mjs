// A reminder about a photo has a small picture of it, which a browser makes. That another device has it from the list, without asking the server for the photo,
// is in src/chat/reminders.test.ts and src/features/reminders/reminders.test.tsx.
import assert from 'node:assert/strict'
import {openRoom, pressLong, sky, until, uploadEncrypted} from './fixture.mjs'

export const everyFewHours = 'that it holds no address, and nothing its sender hid, has fast tests (reminderPictures.test.ts)'

export const run = async ({page, app, bob, roomId, signIn, unlock, step, shot}) => {
  await bob.setDisplayName('Bea')
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const [lake, secret] = await Promise.all([60, 200].map(async hue => uploadEncrypted(bob, await sky(page, hue))))
  const info = {w: 400, h: 300, mimetype: 'image/png', size: 40_000}
  const send = content => bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.image', info, ...content})
  await send({body: 'The lake', filename: 'lake.png', file: lake})
  await send({body: 'The present', filename: 'present.png', file: secret, 'page.codeberg.everypizza.msc4193.spoiler': true})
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
  await shot('all')
  step('a reminder about a photo shows a small picture of it, unless its sender hid it')
}
