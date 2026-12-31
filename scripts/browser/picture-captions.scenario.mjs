// What stands in a bubble with a picture: its caption, a quote, the time.
import assert from 'node:assert/strict'
import {openRoom, sky} from './fixture.mjs'

const LONG = 'We walked around the whole lake before breakfast, and nobody else was there until the first boat came over'

export const run = async ({page, app, bob, roomId, signIn, unlock, step, shot}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  const {content_uri: url} = await bob.uploadContent(await sky(page, 200), {type: 'image/png', name: 'lake.png'})
  const events = {}
  const send = async (name, w, h, {caption = `${name}.png`, kind = 'm.image', ...more} = {}) => {
    events[name] = (await bob.sendEvent(roomId, 'm.room.message', {msgtype: kind, filename: `${name}.png`, body: caption, url, info: {w, h, mimetype: 'image/png'}, ...more})).event_id
  }
  const {event_id: said} = await bob.sendTextMessage(roomId, LONG)
  await send('tall', 900, 1600, {caption: LONG})
  await send('wide', 1600, 900, {caption: LONG})
  await send('tiny', 60, 60, {caption: LONG})
  await send('short', 60, 60, {caption: 'Oh'})
  await send('film', undefined, undefined, {caption: LONG, kind: 'm.video'})
  await send('answer', 1080, 2400, {'m.relates_to': {'m.in_reply_to': {event_id: said}}})
  await send('alone', 1200, 1600)
  await openRoom(page, /Secret plans/)
  await page.getByRole('button', {name: 'Open alone.png'}).waitFor()
  const sizes = async name => {
    const bubble = page.locator(`.message[data-event="${events[name]}"] .bubble`)
    await bubble.scrollIntoViewIfNeeded()
    const [around, picture, time] = await Promise.all([bubble, bubble.locator('.photo'), bubble.locator('.meta')].map(part => part.boundingBox()))
    return {around, picture, time, sides: [picture.x - around.x, around.x + around.width - picture.x - picture.width].map(Math.round)}
  }
  await page.locator(`.message[data-event="${events.alone}"] .photo img`).waitFor()
  // The last is how wide a bubble gets: 480 and 4 on each side, or what the window leaves.
  for (const [width, height, most] of [[390, 844, 304], [320, 640, 245], [1280, 800, 488]]) {
    await page.setViewportSize({width, height})
    const at = {}
    for (const name in events) at[name] = await sizes(name)
    for (const name of ['tall', 'wide', 'film', 'answer', 'alone']) {
      const {around, picture, sides} = at[name]
      assert.deepEqual(sides, [4, 4], `${name} fills its bubble at ${width}`)
      assert.ok(around.width <= most + 1 && picture.height <= 481, `${name} is ${around.width} by ${picture.height} at ${width}`)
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
