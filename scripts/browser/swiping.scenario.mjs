// What a message looks like while it's swiped: its icon is level with it, and nothing around it moves.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {device, openRoom, sendInThread, until} from './fixture.mjs'

/** Where the pictures differ: the top, bottom, left and right of it. */
const inkBetween = (page, pictures) => page.evaluate(async pictures => {
  const [one, other] = await Promise.all(pictures.map(async picture => {
    const image = await createImageBitmap(new Blob([Uint8Array.from(atob(picture), letter => letter.charCodeAt(0))]))
    const canvas = new OffscreenCanvas(image.width, image.height).getContext('2d')
    canvas.drawImage(image, 0, 0)
    return canvas.getImageData(0, 0, image.width, image.height)
  }))
  const ink = {top: Infinity, bottom: -Infinity, left: Infinity, right: -Infinity}
  for (let i = 0; i < one.data.length; i += 4) {
    if (Math.abs(one.data[i] - other.data[i]) < 40) continue
    const [x, y] = [i / 4 % one.width, Math.floor(i / 4 / one.width)]
    Object.assign(ink, {top: Math.min(ink.top, y), bottom: Math.max(ink.bottom, y + 1), left: Math.min(ink.left, x), right: Math.max(ink.right, x + 1)})
  }
  return ink
}, pictures.map(picture => picture.toString('base64')))

export const run = async ({page, app, alice, bob, signIn, step, shot, homeserver}) => {
  const jonas = await device(homeserver, `jonas-${alice.getUserIdLocalpart()}`, {register: true})
  await Promise.all([bob.setDisplayName('Mika Lund'), jonas.setDisplayName('Jonas Feld')])
  const {room_id: room} = await alice.createRoom({name: 'Lake weekend', invite: [bob, jonas].map(each => each.getUserId())})
  await Promise.all([bob, jonas].map(each => each.joinRoom(room)))
  const say = async (who, body) => (await who.sendTextMessage(room, body)).event_id
  const react = async (event_id, ...keys) => { for (const key of keys) for (const who of [bob, jonas]) await who.sendEvent(room, 'm.reaction', {'m.relates_to': {rel_type: 'm.annotation', event_id, key}}) }
  for (let i = 1; i <= 25; i++) await say(jonas, `Packing list, part ${i}`)
  const {content_uri: url} = await bob.uploadContent(readFileSync('public/icon-512.png'), {type: 'image/png'})
  const ids = {
    'many lines, a name, reactions and a thread': await say(bob, 'It has the path behind the mill, which isn’t in any of the new ones. '.repeat(4)),
    'one line': await say(bob, 'Saturday?'),
    'a picture': (await bob.sendEvent(room, 'm.room.message', {msgtype: 'm.image', body: 'map.png', url, info: {mimetype: 'image/png', w: 512, h: 512}})).event_id,
    'one line with a name': await say(jonas, 'Yes!'),
    'one’s own': await say(alice, 'Who brings the stove? '.repeat(9)),
    'one’s own, with more below than it’s wide': await say(alice, 'Me'),
  }
  await react(ids['many lines, a name, reactions and a thread'], '👍')
  await react(ids['one’s own, with more below than it’s wide'], '👍', '🎉', '🔥')
  await sendInThread(jonas, room, ids['many lines, a name, reactions and a thread'], 'Is it readable?')

  await page.setViewportSize({width: 1280, height: 800})
  await page.goto(app)
  await signIn()
  await openRoom(page, /Lake weekend/)
  const around = row => row.evaluate(element => {
    const timeline = element.closest('.timeline')
    const {clientWidth, clientHeight, scrollWidth, scrollHeight, scrollTop} = timeline
    return {clientWidth, clientHeight, scrollWidth, scrollHeight, scrollTop, tops: [...timeline.querySelectorAll('.bubble')].map(bubble => bubble.getBoundingClientRect().top)}
  })
  const look = async (where, name, id, label) => {
    const what = `${name}, ${label}`
    const row = where.locator(`.message[data-event="${id}"]`)
    const [bubble, icon] = [row.locator('.bubble'), row.locator('.swipe-icon')]
    await row.scrollIntoViewIfNeeded()
    await until('it to stay where it is', async () => {
      const {y} = await bubble.boundingBox()
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      return (await bubble.boundingBox()).y === y
    })
    const [still, at] = [await around(row), await bubble.boundingBox()]
    assert.equal(still.scrollWidth, still.clientWidth, what)
    const pointer = (type, dx) => bubble.dispatchEvent(type, {pointerType: 'touch', isPrimary: true, clientX: at.x + dx, clientY: at.y})
    await pointer('pointerdown', 0)
    for (const dx of [20, 75]) await pointer('pointermove', dx)
    await row.and(page.locator('[data-swipe=ready]')).waitFor()
    await shot(`${label}-${name}`.replace(/[^a-z]+/g, '-'))
    const swiping = await around(row)
    const clip = await row.boundingBox()
    const picture = () => page.screenshot({clip, caret: 'initial'}) // hiding it adds a style, which WebKit reports as blocked
    const withIcon = await picture()
    await icon.evaluate(element => { element.style.opacity = 0 })
    const ink = await inkBetween(page, [withIcon, await picture()])
    await icon.evaluate(element => { element.style.opacity = '' })
    await pointer('pointercancel', 75)
    await row.and(page.locator('[data-swipe]')).waitFor({state: 'detached'})
    await bubble.evaluate(element => Promise.all(element.getAnimations().map(({finished}) => finished)))
    return {what, still, swiping, level: clip.y + (ink.top + ink.bottom) / 2 - (at.y + at.height / 2), from: clip.x + ink.left - at.x, to: clip.x + ink.right - at.x}
  }
  const conversation = page.locator('.conversation')
  const looks = []
  for (const [name, id] of Object.entries(ids)) looks.push(await look(conversation, name, id, 'wide'))
  await conversation.getByRole('link', {name: /1 reply/}).click()
  const thread = page.getByRole('region', {name: 'Thread', exact: true})
  await thread.getByText('Is it readable?').waitFor()
  for (const [name, id] of Object.entries(ids)) looks.push(await look(conversation, name, id, 'beside a thread'))
  looks.push(await look(thread, 'its first message', ids['many lines, a name, reactions and a thread'], 'in a thread'))
  if (process.env.SHOW) console.log(`[chromium] ${looks.map(({what, still, swiping, level, from, to}) => `${what}: level ${level}, ${from} to ${to}, wide ${still.scrollWidth}→${swiping.scrollWidth} of ${still.clientWidth}→${swiping.clientWidth}, high ${still.clientHeight}→${swiping.clientHeight}`).join('\n')}`)
  for (const {what, still, swiping} of looks) assert.deepEqual(swiping, still, `nothing may get wider, higher or move: ${what}`)
  step('nothing around a message moves while it’s swiped')
  for (const {what, level, from, to} of looks) {
    assert.ok(Math.abs(level) <= 1.5, `the icon must be level with the message: ${what}, ${level}`)
    assert.ok(from >= 0 && to <= 56, `and where the message was: ${what}, ${from} to ${to}`)
  }
  step('its icon is level with it')
}
