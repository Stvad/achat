// The pictures that achat leaves on the device for notifications, which can't get any themselves.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {addExtension, pretendPush, signOut, until} from './fixture.mjs'

export const prepare = async (context, about) => {
  await pretendPush(context, about)
  await context.addInitScript(() => {
    if (!localStorage.getItem('test.begun')) localStorage.setItem('achat.notifications', '{"wanted":true}')
    localStorage.setItem('test.begun', 'yes')
  })
}

/** One of a person's own: the group is a surprise, and its name isn't for everybody who sees the phone. */
const SURPRISE = `/** @name Surprise */
export default ({notificationLooksFacet}) => notificationLooksFacet.of({id: 'surprise', look: ({name}) => name === 'Holiday plans' ? {show: 'name', silent: true, sign: '🎁', title: 'Dentist'} : null})`

export const run = async ({page, app, browserName, alice, bob, signIn, unlock, step, shot}) => {
  if (browserName !== 'chromium') return step('only where notifications can be pretended')
  const {content_uri: url} = await alice.uploadContent(new Blob([readFileSync('public/icon-512.png')]), {type: 'image/png'})
  const {room_id: group} = await alice.createRoom({name: 'Holiday plans', invite: [bob.getUserId()]})
  await alice.sendStateEvent(group, 'm.room.avatar', {url}, '')
  const {room_id: plain} = await alice.createRoom({name: 'Book club', invite: [bob.getUserId()]})
  await page.goto(app)
  await signIn()
  await unlock()

  const iconOf = roomId => page.evaluate(async id => (await (await (await self.keptForNotifications.open()).match(`/picture/${encodeURIComponent(id)}`))?.json())?.icon, roomId)
  /** What's drawn there, as red, green, blue and how solid. */
  const pixels = icon => page.evaluate(async source => {
    const image = new Image()
    image.src = source
    await image.decode()
    const canvas = Object.assign(document.createElement('canvas'), {width: image.width, height: image.height})
    const context = canvas.getContext('2d')
    context.drawImage(image, 0, 0)
    return {size: [image.width, image.height], corner: [...context.getImageData(1, 1, 1, 1).data], edge: [...context.getImageData(96, 4, 1, 1).data], length: source.length}
  }, icon)
  /** Of the icon that the group has for its picture. */
  const {edge: green} = await pixels('/icon-192.png')
  const icons = await until('the picture, not only letters in its place', async () => {
    const both = await Promise.all([group, plain].map(iconOf))
    if (!both.every(Boolean)) return false
    const {edge} = await pixels(both[0])
    return edge.every((part, i) => Math.abs(part - green[i]) < 12) && both
  })
  for (const icon of icons) {
    const {size, corner, edge, length} = await pixels(icon)
    assert.deepEqual([size, corner[3], edge[3]], [[192, 192], 0, 255], 'square, with round corners')
    assert.ok(length < 40_000, `${length} characters`)
  }
  const {edge: letters} = await pixels(icons[1])
  assert.ok(letters.some((part, i) => Math.abs(part - green[i]) > 50), 'the other has a colour of its own')
  await page.evaluate(sources => {
    const shelf = Object.assign(document.createElement('p'), {id: 'shelf'})
    shelf.append(...sources.map(src => Object.assign(new Image(), {src})))
    document.body.prepend(shelf)
  }, icons)
  await shot('pictures')
  await page.evaluate(() => document.getElementById('shelf').remove())
  step('a room’s picture, or its letters, are there for the service worker')

  /** What else it's told about a room (scripts/message-notification.test.mjs has what it makes of that). */
  const lookOf = roomId => page.evaluate(async id => (await (await (await self.keptForNotifications.open()).match('/rooms')).json())[id].look ?? null, roomId)
  assert.equal(await lookOf(group), null)
  await addExtension(page, app, SURPRISE)
  const sign = await until('the sign in place of the picture', async () => {
    const icon = await iconOf(group)
    return icon !== icons[0] && icon
  })
  assert.deepEqual([await lookOf(group), await lookOf(plain)], [{show: 'name', silent: true, title: 'Dentist'}, null])
  assert.equal(await iconOf(plain), icons[1])
  await page.evaluate(src => document.body.prepend(Object.assign(new Image(), {id: 'shelf', src})), sign)
  await shot('sign')
  await page.evaluate(() => document.getElementById('shelf').remove())
  step('an extension of one’s own decides how those of a conversation look, and only of that')

  await addExtension(page, app, `/** @name Broken */ export default () => { throw new Error('no') }`)
  await page.goto(`${app}/?safe#/screen/extensions`)
  await page.getByText('Notifications still look as your extensions wanted.').waitFor()
  // Marked, to see when achat has written it anew.
  await page.evaluate(async () => {
    const cache = await self.keptForNotifications.open()
    await cache.put('/rooms', Response.json({...await (await cache.match('/rooms')).json(), marked: {look: 'yes'}}))
  })
  await page.reload()
  await until('achat to have told the service worker again', async () => await page.evaluate(async () => !('marked' in await (await (await self.keptForNotifications.open()).match('/rooms')).json())))
  assert.equal((await lookOf(group)).title, 'Dentist')
  assert.equal(await iconOf(group), sign)
  await shot('safe')
  step('that stays while achat runs without extensions')

  await page.goto(`${app}/#/screen/extensions`)
  await page.getByText('On, but it couldn’t be started.').waitFor()
  await page.locator('section', {hasText: 'Surprise'}).last().getByRole('button', {name: 'Turn off'}).click()
  await until('the picture to be back', async () => await iconOf(group) === icons[0])
  assert.equal(await lookOf(group), null)
  await page.goto(app)
  step('and they’re as before once it’s off, though another one doesn’t run')

  await signOut(page)
  assert.equal(await page.evaluate(async () => (await indexedDB.databases()).some(({name}) => name === 'kept-for-notifications')), false)
  step('and gone after signing out')
}
