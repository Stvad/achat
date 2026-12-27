// All photos, files and links of a chat, also those far back that the chat hasn't loaded.
import assert from 'node:assert/strict'
import {inConversation, openRoom, until, uploadEncrypted} from './fixture.mjs'

/** A picture of a sky, each `hue` another one. */
const sky = (page, hue) => page.evaluate(async hue => {
  const canvas = Object.assign(document.createElement('canvas'), {width: 400, height: 300})
  const context = canvas.getContext('2d')
  const colours = context.createLinearGradient(0, 0, 400, 300)
  colours.addColorStop(0, `hsl(${hue} 80% 75%)`)
  colours.addColorStop(1, `hsl(${hue + 90} 60% 30%)`)
  context.fillStyle = colours
  context.fillRect(0, 0, 400, 300)
  return canvas.toDataURL('image/png').split(',')[1]
}, hue).then(base64 => Buffer.from(base64, 'base64'))

export const run = async ({page, app, gate, bob, roomId, signIn, unlock, step, shot}) => {
  const send = (content, extra = {}) => bob.sendEvent(roomId, 'm.room.message', {...content, ...extra})
  const urls = []
  for (let i = 0; i < 6; i++) urls.push((await bob.uploadContent(await sky(page, i * 60), {type: 'image/png'})).content_uri)
  const [url] = urls
  const photo = (body, i = 0) => ({msgtype: 'm.image', body, url: urls[i % 6], info: {w: 400, h: 300, mimetype: 'image/png'}})
  // More than one page of them, and the first is the oldest.
  for (let i = 1; i <= 210; i++) await send(photo(`lake ${i}.png`, i)) // the engine gives 200 at once
  await send({msgtype: 'm.file', body: 'plan of the garden.pdf', url, info: {size: 12_000, mimetype: 'application/pdf'}})
  await send({msgtype: 'm.audio', body: 'Voice message.ogg', url, info: {mimetype: 'audio/ogg'}, 'org.matrix.msc3245.voice': {}})
  await bob.sendTextMessage(roomId, 'the pier: https://www.example.com/pier')
  const {event_id: root} = await bob.sendTextMessage(roomId, 'who has pictures?')
  await send({...photo('in a thread.png'), url: undefined, file: await uploadEncrypted(bob, await sky(page, 200))}, {'m.relates_to': {rel_type: 'm.thread', event_id: root}})
  const {event_id: deleted} = await send(photo('deleted.png'))
  await bob.redactEvent(roomId, deleted)
  await fetch(`${bob.baseUrl}/_matrix/client/v3/rooms/${roomId}/send/m.room.message/slipped-in`, {
    method: 'PUT', headers: {Authorization: `Bearer ${bob.getAccessToken()}`}, body: JSON.stringify(photo('slipped in.png')),
  })
  for (let i = 1; i <= 38; i++) await bob.sendTextMessage(roomId, `line ${i}.`)
  await bob.sendTextMessage(roomId, 'the boat: https://www.example.com/boat')
  await send({
    msgtype: 'm.text', body: 'it ends like this: https://example.org/they-marry', format: 'org.matrix.custom.html',
    formatted_body: 'it ends like this: <span data-mx-spoiler><a href="https://example.org/they-marry">https://example.org/they-marry</a></span>',
  })
  for (const i of [39, 40]) await bob.sendTextMessage(roomId, `line ${i}.`)

  await page.setViewportSize({width: 390, height: 844})
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  await inConversation(page, 'line 40.').waitFor()
  await page.getByRole('heading', {name: 'Secret plans'}).getByRole('link').click()
  await page.getByRole('link', {name: 'Photos and files'}).click()

  const list = page.getByRole('region', {name: 'Photos and files'})
  const tiles = list.locator('.tiles a')
  await until('the photos to be found while the history is being read', async () => await tiles.count() >= 60, 60_000)
  const drawn = () => list.locator('.tiles img').evaluateAll(images => images.filter(image => image.naturalWidth > 0).length)
  await until('some to be drawn, also below what’s visible', async () => await drawn() > await tiles.evaluateAll(all => all.filter(each => each.getBoundingClientRect().top < innerHeight).length))
  await shot('photos')
  await until('all of them after going to the end', async () => {
    await list.locator('.shared-files').evaluate(element => { element.scrollTop = element.scrollHeight })
    return await tiles.count() === 212
  }, 90_000)
  await until('those far above to be let go', async () => await tiles.first().locator('img').count() === 0)
  await list.locator('.shared-files').evaluate(element => { element.scrollTop = 0 })
  const {event_id: passing} = await send(photo('passing.png'))
  await until('a new one', async () => await tiles.count() === 213)
  await bob.redactEvent(roomId, passing)
  await until('it to leave again', async () => await tiles.count() === 212)
  await list.locator('.shared-files').evaluate(element => { element.scrollTop = element.scrollHeight })
  step('all photos of a chat are in one place, also those that the chat hasn’t loaded, without the deleted one')

  const viewer = page.getByRole('region', {name: 'Photo', exact: true})
  const opened = viewer.locator('.stage img')
  const top = await list.locator('.shared-files').evaluate(element => element.scrollTop)
  await tiles.last().click()
  await opened.waitFor()
  assert.equal(await opened.getAttribute('alt'), 'lake 1.png')
  const oldest = page.url()
  await page.keyboard.press('ArrowRight')
  await until('the next one', async () => await opened.getAttribute('alt') === 'lake 2.png')
  await shot('large')
  await page.goBack()
  await until('the same place in the list', async () => Math.abs(await list.locator('.shared-files').evaluate(element => element.scrollTop) - top) < 2)
  for (const [how, close] of [['Escape', () => page.keyboard.press('Escape')], ['‹', () => viewer.getByRole('button', {name: 'Back to Photos and files'}).click()]]) {
    await tiles.last().click()
    await opened.waitFor()
    await close()
    await until(`the same place after ${how}`, async () => await viewer.count() === 0 && Math.abs(await list.locator('.shared-files').evaluate(element => element.scrollTop) - top) < 2)
  }
  await tiles.last().click()
  await opened.waitFor()
  await page.keyboard.press('Escape')
  await until('the focus on what’s in sight', () => list.locator('.tiles a:focus').evaluateAll(([tile]) => !!tile && tile.getBoundingClientRect().top >= 0 && tile.getBoundingClientRect().bottom <= innerHeight + 200))
  step('one opens large, leads to the ones around it, and back to the same place')

  await list.locator('.shared-files').evaluate(element => { element.scrollTop = 0 })
  let answer = null
  const held = new Promise(resolve => { answer = resolve })
  gate.meddle = ({path}) => (/\/rooms\/[^/]+\/event\//.test(path) ? {before: () => held} : undefined)
  await tiles.first().click()
  await opened.waitFor()
  assert.equal(await opened.getAttribute('alt'), 'slipped in.png')
  await viewer.getByText('checking…').waitFor()
  assert(await viewer.getByRole('button', {name: 'Save'}).isDisabled(), 'nobody saves it before that’s known')
  gate.meddle = null
  answer()
  await viewer.getByText('Not encrypted').waitFor()
  await page.keyboard.press('ArrowLeft')
  await until('the one in the thread', async () => await opened.getAttribute('alt') === 'in a thread.png')
  await until('it to be looked up', () => viewer.getByRole('button', {name: 'Save'}).isEnabled())
  assert.equal(await viewer.locator('.trust').count(), 0, 'an ordinary one has no warning')
  await viewer.getByRole('link', {name: 'Show in chat'}).click()
  await page.getByRole('region', {name: 'Thread', exact: true}).locator('.message .photo').waitFor()
  step('what wasn’t encrypted says so once it’s large, and each leads to its message, in a thread too')

  await page.goto(`${app}/#/room/${encodeURIComponent(roomId)}/shared/files`)
  const rows = list.locator('.rows a')
  await until('the file', async () => (await rows.allInnerTexts()).some(text => text.includes('plan of the garden.pdf')))
  assert.equal(await rows.count(), 1, 'voice messages aren’t files that anyone looks for')
  await shot('files')
  await list.getByText('Links').click()
  await until('the link', async () => (await rows.allInnerTexts()).some(text => text.includes('example.com/boat')))
  const links = (await rows.allInnerTexts()).join()
  assert.match(links, /example\.org/)
  assert.doesNotMatch(links, /marry/, 'the chat hides that')
  await shot('links')
  await rows.last().click()
  await inConversation(page, 'the pier:').waitFor()
  step('files and links lead to their messages, and none says what a spoiler hides')

  await page.reload() // so that nothing is left of the lists above
  await inConversation(page, 'the pier:').or(inConversation(page, 'line 40.')).first().waitFor()
  await page.context().setOffline(true)
  await page.goto(`${app}/#/room/${encodeURIComponent(roomId)}/shared`)
  await until('the photos without a connection', async () => await tiles.count() >= 60)
  await page.context().setOffline(false)
  step('the list needs no connection')

  await page.reload()
  await page.goto(oldest)
  await until('the oldest photo', async () => await opened.count() === 1 && await opened.getAttribute('alt') === 'lake 1.png')
  await page.keyboard.press('Escape')
  await tiles.first().waitFor()
  step('the address of a photo leads to it, however far back it is, and from there to all of them')

  await page.setViewportSize({width: 1280, height: 800})
  await inConversation(page, 'line 40.').waitFor()
  assert(await page.locator('.panel.beside').isVisible(), 'the list is beside the chat')
  await shot('beside')
  await tiles.first().click()
  await opened.waitFor()
  assert.equal((await viewer.boundingBox()).width, 1280, 'a photo covers everything')
  await page.keyboard.press('Escape')
  await tiles.first().waitFor()
  await until('only the chat', async () => {
    // The first may count as the second half of a double tap.
    if (await list.count()) await page.getByRole('button', {name: 'Back to the conversation'}).click()
    return await list.count() === 0
  })
  step('on a wide screen the list is beside the chat, and a photo covers both')
}
