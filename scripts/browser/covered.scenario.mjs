// Photos and videos that their sender hid: covered in the chat, in the large view and among all photos, until someone taps.
import assert from 'node:assert/strict'
import {inConversation, openRoom, until, uploadEncrypted} from './fixture.mjs'

const HIDDEN = 'page.codeberg.everypizza.msc4193.spoiler'
const painted = (page, hue) => page.evaluate(hue => {
  const canvas = Object.assign(document.createElement('canvas'), {width: 800, height: 600})
  const context = canvas.getContext('2d')
  const colours = context.createLinearGradient(0, 0, 800, 600)
  colours.addColorStop(0, `hsl(${hue} 80% 75%)`)
  colours.addColorStop(1, `hsl(${hue + 90} 60% 30%)`)
  context.fillStyle = colours
  context.fillRect(0, 0, 800, 600)
  return canvas.toDataURL('image/png').split(',')[1]
}, hue).then(base64 => Buffer.from(base64, 'base64'))

export const run = async ({page, app, gate, bob, roomId, signIn, unlock, step, shot}) => {
  const photo = async (body, hue, extra = {}) => bob.sendEvent(roomId, 'm.room.message', {
    msgtype: 'm.image', body, file: await uploadEncrypted(bob, await painted(page, hue)), info: {w: 800, h: 600, mimetype: 'image/png'}, ...extra,
  })
  const hidden = await uploadEncrypted(bob, await painted(page, 120))
  await photo('lake.png', 0)
  const {event_id: hiddenId} = await bob.sendEvent(roomId, 'm.room.message', {
    msgtype: 'm.image', body: 'they-marry.png', file: hidden, [HIDDEN]: true, [`${HIDDEN}.reason`]: 'the end of the film',
    info: {w: 800, h: 600, mimetype: 'image/png', 'xyz.amorgan.blurhash': 'LEHV6nWB2yk8pyo0adR*.7kCMdnj'},
  })
  await photo('boat.png', 200)
  await bob.sendEvent(roomId, 'm.room.message', {
    msgtype: 'm.video', body: 'their-dance.mp4', file: hidden, [HIDDEN]: true, info: {w: 800, h: 600, mimetype: 'video/mp4', thumbnail_file: hidden, thumbnail_info: {mimetype: 'image/png'}},
  })
  await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.text', body: 'what do you think?', 'm.relates_to': {'m.in_reply_to': {event_id: hiddenId}}})
  await page.setViewportSize({width: 390, height: 844})
  await page.goto(app)
  await signIn()
  const loaded = []
  gate.meddle = ({path}) => { if (path.includes('/media/')) loaded.push(path) }
  const isLoaded = () => loaded.some(path => path.includes(hidden.url.split('/').at(-1)))
  await unlock()
  await openRoom(page, /Secret plans/)
  await inConversation(page, 'what do you think?').waitFor()
  const show = page.locator('.message').getByRole('button', {name: 'Show the hidden photo: the end of the film'})
  const pictures = page.locator('.message .photo img')
  await until('the photos that nobody hid', async () => await pictures.count() === 2)
  await show.scrollIntoViewIfNeeded()
  assert.equal(await page.getByText('they-marry').count(), 0)
  await shot('chat')

  const {width, height} = await show.boundingBox()
  await page.getByRole('button', {name: 'Open lake.png'}).click()
  const viewer = page.locator('.viewer')
  const large = viewer.locator('.stage img')
  await large.waitFor()
  await page.keyboard.press('ArrowRight')
  const cover = viewer.getByRole('button', {name: 'Show the hidden photo: the end of the film'})
  await cover.waitFor()
  assert(await viewer.getByRole('button', {name: 'Save'}).isDisabled())
  await shot('large')
  const box = await cover.boundingBox()
  const swipe = async by => {
    await page.mouse.move(box.x + box.width / 2, box.y + 40)
    await page.mouse.down()
    await page.mouse.move(box.x + box.width / 2 + by, box.y + 40, {steps: 4})
    await page.mouse.up()
  }
  await swipe(-120)
  await until('the one after it', async () => await large.count() === 1 && await large.getAttribute('alt') === 'boat.png')
  await swipe(120)
  await cover.waitFor()
  await page.goBack()
  await viewer.waitFor({state: 'detached'})

  await page.goto(`${app}/#/room/${encodeURIComponent(roomId)}/shared`)
  const tiles = page.getByRole('region', {name: 'Photos and files'}).locator('.tiles a')
  await until('all of them', async () => await tiles.count() === 4)
  await until('those that nobody hid', async () => await tiles.locator('img').count() === 2)
  const tile = tiles.and(page.getByRole('link', {name: /^Hidden photo/}))
  await tile.getByText('the end of the film').waitFor()
  await shot('all')
  assert(!isLoaded(), 'what’s hidden isn’t even loaded')
  step('what its sender hid is covered in the chat, among all photos, and when one swipes to it')

  await tile.click()
  await cover.dblclick()
  await until('the picture', async () => await large.count() === 1 && await large.getAttribute('alt') === 'they-marry.png')
  assert(isLoaded(), 'now it is')
  assert.match(await large.evaluate(image => image.style.transform), /scale\(1\)/, 'the second tap of two is dropped')
  await page.goBack()
  await until('it among the others', async () => await tiles.locator('img').count() === 3)
  await page.goBack()
  await until('it in the chat', async () => await pictures.count() === 3)
  const shown = await page.getByRole('button', {name: 'Open they-marry.png'}).boundingBox()
  assert.deepEqual([shown.width, shown.height], [width, height], 'nothing moves')
  await page.getByRole('button', {name: 'Show the hidden video'}).click()
  await page.getByRole('button', {name: 'Play their-dance.mp4'}).waitFor()
  step('a tap shows it everywhere, without opening or playing it')

  await page.goto(`${app}/#/`)
  await openRoom(page, /Secret plans/)
  await show.waitFor()
  step('leaving the chat covers it again')
}
