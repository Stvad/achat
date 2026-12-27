// Photos and videos that their sender hid: covered in the chat, in the large view and among all photos, until someone taps.
import assert from 'node:assert/strict'
import {inConversation, openRoom, pressLong, sky, until, uploadEncrypted} from './fixture.mjs'

const HIDDEN = 'page.codeberg.everypizza.msc4193.spoiler'

export const run = async ({page, app, gate, bob, roomId, signIn, unlock, step, shot}) => {
  const photo = async (body, hue) => bob.sendEvent(roomId, 'm.room.message', {
    msgtype: 'm.image', body, file: await uploadEncrypted(bob, await sky(page, hue)), info: {w: 400, h: 300, mimetype: 'image/png'},
  })
  const hidden = await uploadEncrypted(bob, await sky(page, 120))
  await photo('lake.png', 0)
  const {event_id: hiddenId} = await bob.sendEvent(roomId, 'm.room.message', {
    msgtype: 'm.image', body: 'they-marry.png', file: hidden, [HIDDEN]: true, [`${HIDDEN}.reason`]: 'the end of the film',
    info: {w: 400, h: 300, mimetype: 'image/png', 'xyz.amorgan.blurhash': 'LEHV6nWB2yk8pyo0adR*.7kCMdnj'},
  })
  await photo('boat.png', 200)
  await bob.sendEvent(roomId, 'm.room.message', {
    msgtype: 'm.video', body: 'their-dance.mp4', file: hidden, [HIDDEN]: true, info: {w: 400, h: 300, mimetype: 'video/mp4', thumbnail_file: hidden, thumbnail_info: {mimetype: 'image/png'}},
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

  await page.goto(`${app}/#/room/${encodeURIComponent(roomId)}/search`)
  const found = page.getByRole('region', {name: 'Messages'})
  for (const [name, instead] of [['lake', 'lake.png'], ['marry', 'Hidden photo'], ['dance', 'Hidden video']]) {
    await page.getByLabel('Search in this conversation').fill(name)
    await found.getByRole('link', {name: new RegExp(`: ${instead}`)}).waitFor()
    assert.equal(await found.getByRole('link').count(), 1)
  }
  await shot('found')
  step('a search finds it by its name, without giving that away')

  await page.goBack()
  await tile.click()
  await cover.click()
  await until('the picture', async () => await large.count() === 1 && await large.getAttribute('alt') === 'they-marry.png')
  assert(isLoaded(), 'now it is')
  await page.goBack()
  await until('it among the others', async () => await tiles.locator('img').count() === 3)
  await page.goBack()
  await until('it in the chat', async () => await pictures.count() === 3)
  const shown = await page.getByRole('button', {name: 'Open they-marry.png'}).boundingBox()
  assert.deepEqual([shown.width, shown.height], [width, height], 'nothing moves')
  await page.getByRole('button', {name: 'Show the hidden video'}).click()
  await page.getByRole('button', {name: 'Play their-dance.mp4'}).waitFor()
  step('a tap shows it everywhere, without opening or playing it')

  const send = page.getByRole('dialog', {name: 'Send files'}).getByRole('button', {name: 'Send', exact: true})
  const forward = async () => {
    await (await pressLong(page, page.getByRole('button', {name: 'Open they-marry.png'}))).getByRole('button', {name: 'Forward'}).click()
    await page.locator('.pick', {hasText: 'Secret plans'}).click()
    await page.getByRole('dialog', {name: 'Send files'}).getByText('Hidden photo').waitFor()
  }
  await forward()
  await shot('forward')
  await send.click()
  await page.getByRole('button', {name: 'Show the hidden photo', exact: true}).waitFor()
  step('one that’s forwarded stays hidden for whoever gets it')

  await forward()
  gate.sendsToForbid = 1
  await send.click()
  await page.getByRole('status').getByText('“Hidden photo” wasn’t sent').waitFor()
  await page.goto(`${app}/#/`)
  await page.getByRole('link', {name: /Secret plans/}).getByText('Hidden photo').waitFor()
  assert.equal(await page.getByText('they-marry').count(), 0)
  step('nor is it named when it can’t be sent')

  await openRoom(page, /Secret plans/)
  await show.waitFor()
  step('leaving the chat covers it again')
}
