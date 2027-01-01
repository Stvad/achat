// A small picture in the quote of a photo, a video or a sticker, also when the original isn't loaded. And what stands in a bubble with a picture: its
// caption, a quote, the time.
import assert from 'node:assert/strict'
import {encryption, hold, inTens, keysInBackup, onScreen, openRoom, plainText, pressLong, sky, until, uploadEncrypted} from './fixture.mjs'

export const everyFewHours = 'that nothing shows of what its sender hid has fast tests (replies.test.ts, quotedPictures.test.ts)'

const HIDDEN = 'page.codeberg.everypizza.msc4193.spoiler'
const LONG = 'We walked around the whole lake before breakfast, and nobody else was there until the first boat came over'
const nameOf = ({url}) => url.split('/').at(-1)

export const run = async ({page, app, gate, alice, bob, roomId, signIn, unlock, step, shot}) => {
  await bob.setDisplayName('Bob') // the usual one takes two lines beside a picture
  const {room_id: oldRoom} = await alice.createRoom({name: 'Old photos', invite: [bob.getUserId()], initial_state: [encryption]})
  await bob.joinRoom(oldRoom)
  await until('Bob to know that it’s encrypted', () => bob.getCrypto().isEncryptionEnabledInRoom(oldRoom))
  const [large, small, light, behind, still] = await Promise.all([10, 60, 120, 200, 280].map(async hue => uploadEncrypted(bob, await sky(page, hue))))
  const {content_uri: wave} = await bob.uploadContent(await sky(page, 330), {type: 'image/png'})
  const info = {w: 400, h: 300, mimetype: 'image/png', size: 4_000_000, thumbnail_file: small, thumbnail_info: {mimetype: 'image/png'}}
  const send = async (room, type, content) => (await bob.sendEvent(room, type, content)).event_id
  const ids = {
    lake: await send(oldRoom, 'm.room.message', {msgtype: 'm.image', body: 'lake.png', file: large, info}),
    light: await send(oldRoom, 'm.room.message', {msgtype: 'm.image', body: 'light.png', file: light, info: {w: 400, h: 300, mimetype: 'image/png', size: 40_000}}),
    film: await send(oldRoom, 'm.room.message', {msgtype: 'm.video', body: 'film.mp4', file: large, info: {mimetype: 'video/mp4', thumbnail_file: still}}),
    wave: await send(oldRoom, 'm.sticker', {body: 'wave', url: wave, info: {w: 400, h: 300, mimetype: 'image/png'}}),
    hidden: await send(oldRoom, 'm.room.message', {msgtype: 'm.image', body: 'they-marry.png', file: behind, [HIDDEN]: true, info: {...info, size: 40_000, thumbnail_file: behind, 'xyz.amorgan.blurhash': 'LEHV6nWB2yk8pyo0adR*.7kCMdnj'}}),
    words: await send(oldRoom, 'm.room.message', {msgtype: 'm.text', body: 'Words'}),
  }
  await inTens(60, i => plainText(bob, oldRoom, `more ${i}`))
  for (const [name, id] of Object.entries(ids)) await send(oldRoom, 'm.room.message', {msgtype: 'm.text', body: `about ${name}`, 'm.relates_to': {'m.in_reply_to': {event_id: id}}})

  await keysInBackup(alice, 2)
  // Four held pictures and two syncs take all six connections that a browser opens to a server, and then the last quotes can't be asked for.
  // So syncs are short, and the originals stay away because the server says that there's nothing older, not because it holds that page.
  gate.hasShortSyncs = true
  const fetched = []
  gate.meddle = ({method, path}) => {
    if (method === 'GET' && /\/media\//.test(path)) fetched.push(path)
    if (/\/messages\?/.test(path)) return {status: 200, json: {chunk: [], start: 'here'}}
  }
  await page.goto(app)
  await signIn()
  await unlock()
  const isFetched = file => fetched.some(path => path.includes(nameOf(file)))
  const quoteIn = text => page.locator('.message', {has: page.locator('.text', {hasText: text})}).locator('.quote')
  /** Whether it's drawn, and not only there. */
  const hasPicture = quote => quote.locator('.tiny-picture img').evaluateAll(all => all.length === 1 && all[0].complete && all[0].naturalWidth > 0)

  const letGo = hold(gate, 'downloadsHeld')
  await openRoom(page, /Old photos/)
  await quoteIn('about lake').getByText('Photo', {exact: true}).waitFor()
  await quoteIn('about film').getByText('Video', {exact: true}).waitFor()
  await quoteIn('about wave').getByText('Sticker', {exact: true}).waitFor()
  await quoteIn('about words').getByText('Words').waitFor()
  await quoteIn('about hidden').getByText('Photo', {exact: true}).waitFor()
  await until('all quotes', async () => await page.locator('.tiny-picture').count() === 4)
  const boxes = () => page.locator('.quote').evaluateAll(all => all.map(quote => { const {y, width, height} = quote.getBoundingClientRect(); return [y, width, height].map(Math.round) }))
  const before = await boxes()
  assert.equal(new Set(before.map(([, , height]) => height)).size, 1, `one with a picture is as high as one with words: ${before.join(' | ')}`)
  assert.ok(![small, still, light, {url: wave}].some(isFetched), 'the pictures still wait')
  letGo()
  for (const name of ['lake', 'light', 'film', 'wave']) await until(`the picture of ${name}`, () => hasPicture(quoteIn(`about ${name}`)))
  assert.deepEqual(await boxes(), before, 'nothing moves')
  assert.equal(await quoteIn('about film').locator('.tiny-picture svg').count(), 1, 'a video is marked as one')
  assert.equal(await page.locator(`[data-event="${ids.lake}"]`).count(), 0, 'it must not be loaded yet for this to mean anything')
  assert.ok(isFetched(small) && !isFetched(large), `only the small one is fetched: ${fetched}`)
  await shot('not-loaded')
  step('a quote shows a small picture of a photo, a video or a sticker, without the original being loaded and without moving anything')

  assert.equal(await quoteIn('about hidden').locator('.tiny-picture').count(), 0)
  assert.ok(!isFetched(behind), 'what’s hidden isn’t even fetched')
  await bob.sendEvent(oldRoom, 'm.room.message', {msgtype: 'm.image', body: '* light.png', file: light, 'm.new_content': {msgtype: 'm.image', body: 'light.png', file: light, info: {size: 40_000}, [HIDDEN]: true}, 'm.relates_to': {rel_type: 'm.replace', event_id: ids.light}})
  await quoteIn('about light').locator('.tiny-picture').waitFor({state: 'detached'})
  await quoteIn('about light').getByText('Photo', {exact: true}).waitFor()
  await bob.redactEvent(oldRoom, ids.lake)
  await quoteIn('about lake').getByText('isn’t available').waitFor()
  assert.equal(await quoteIn('about lake').locator('.tiny-picture').count(), 0)
  step('not one that its sender hid, also if they did so later, and none once it’s deleted')

  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await openRoom(page, /Secret plans/)
  const photo = async (body, hue) => send(roomId, 'm.room.message', {msgtype: 'm.image', body, file: await uploadEncrypted(bob, await sky(page, hue)), info: {w: 400, h: 300, mimetype: 'image/png', size: 40_000}})
  const [first] = [await photo('first.png', 20), await photo('second.png', 220)]
  await page.getByRole('button', {name: 'Open second.png'}).waitFor()
  await (await pressLong(page, page.locator(`[data-event="${first}"] .bubble`))).getByRole('button', {name: 'Reply', exact: true}).click()
  await page.getByLabel('Message', {exact: true}).fill('this one!')
  await page.getByRole('button', {name: 'Send'}).click()
  await until('the picture', () => hasPicture(quoteIn('this one!')))
  const [red, , blue] = await quoteIn('this one!').locator('.tiny-picture img').evaluate(image => {
    const context = Object.assign(document.createElement('canvas'), {width: 1, height: 1}).getContext('2d')
    context.drawImage(image, 0, 0, 1, 1)
    return [...context.getImageData(0, 0, 1, 1).data]
  })
  assert.ok(red > blue, 'the first one is orange, and the second one blue')
  await shot('answered')
  const {width, height} = await quoteIn('this one!').locator('.tiny-picture').boundingBox()
  assert.deepEqual([width, height], [40, 40])
  await inTens(12, i => plainText(bob, roomId, `after that ${i}.`))
  await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.text', body: 'the orange one', 'm.relates_to': {'m.in_reply_to': {event_id: first}}})
  await onScreen(quoteIn('the orange one'))
  const original = page.locator(`[data-event="${first}"]`)
  assert.ok((await original.boundingBox()).y < -300, 'or it wouldn’t say that something led there')
  await until('the picture there, too', () => hasPicture(quoteIn('the orange one')))
  await quoteIn('the orange one').locator('.tiny-picture').click()
  await onScreen(original)
  assert.equal(await page.locator('.viewer').count(), 0, 'a tap on it leads to the message, as anywhere in the quote')
  step('an answer to one of two photos shows which')

  const {content_uri: url} = await bob.uploadContent(await sky(page, 200), {type: 'image/png', name: 'lake.png'})
  const events = {}
  const sendPicture = async (name, w, h, {caption = `${name}.png`, kind = 'm.image', ...more} = {}) => {
    events[name] = (await bob.sendEvent(roomId, 'm.room.message', {msgtype: kind, filename: `${name}.png`, body: caption, url, info: {w, h, mimetype: 'image/png'}, ...more})).event_id
  }
  const {event_id: said} = await bob.sendTextMessage(roomId, LONG)
  await sendPicture('tall', 900, 1600, {caption: LONG})
  await sendPicture('wide', 1600, 900, {caption: LONG})
  await sendPicture('tiny', 60, 60, {caption: LONG})
  await sendPicture('short', 60, 60, {caption: 'Oh'})
  await sendPicture('film', undefined, undefined, {caption: LONG, kind: 'm.video'})
  await sendPicture('answer', 1080, 2400, {'m.relates_to': {'m.in_reply_to': {event_id: said}}})
  await sendPicture('alone', 1200, 1600)
  await page.getByRole('button', {name: 'Open alone.png'}).waitFor()
  /** Where it is, with its picture and the time. */
  const sizes = async name => {
    const bubble = page.locator(`.message[data-event="${events[name]}"] .bubble`)
    await bubble.scrollIntoViewIfNeeded()
    const [around, picture, time] = await Promise.all([bubble, bubble.locator('.photo'), bubble.locator('.meta')].map(part => part.boundingBox()))
    return {around, picture, time, sides: [picture.x - around.x, around.x + around.width - picture.x - picture.width].map(Math.round)}
  }
  // The last is how wide a bubble gets: 480 and 4 on each side, or what the window leaves.
  for (const [width, height, widest] of [[390, 844, 304], [320, 640, 245], [1280, 800, 488]]) {
    await page.setViewportSize({width, height})
    const at = {}
    for (const name in events) at[name] = await sizes(name)
    for (const name of ['tall', 'wide', 'film', 'answer', 'alone']) {
      const {around, picture, sides} = at[name]
      assert.deepEqual(sides, [4, 4], `${name} fills its bubble at ${width}`)
      assert.ok(around.width <= widest + 1 && picture.height <= 481, `${name} is ${around.width} by ${picture.height} at ${width}`)
    }
    assert.deepEqual([at.tiny.around.width, at.tiny.picture.width], [224, 72], 'its caption has room for some words in each line')
    assert.ok(at.short.around.width < 160)
    for (const [name, {time, picture}] of Object.entries(at)) {
      const isInCorner = time.x > picture.x && time.x + time.width < picture.x + picture.width && time.y + time.height < picture.y + picture.height
      assert.equal(isInCorner, ['answer', 'alone'].includes(name), `${name}: only without a caption, the time is in the corner`)
      if (!isInCorner) assert.ok(time.y > picture.y + picture.height)
    }
    await shot(`at-${width}`)
  }
  step('a caption is as wide as its picture, and a tiny one leaves it some room')
}
