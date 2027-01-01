// What a message looks like while it's swiped: its icon is level with it, and nothing around it moves.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {device, openRoom, sendInThread, until} from './fixture.mjs'

export const everyFewHours = 'pixels'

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
    const bubble = row.locator('.bubble')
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
    const icon = await row.locator('.swipe-icon path').boundingBox()
    await pointer('pointercancel', 75)
    await row.and(page.locator('[data-swipe]')).waitFor({state: 'detached'})
    await bubble.evaluate(element => Promise.all(element.getAnimations().map(({finished}) => finished)))
    assert.deepEqual(swiping, still, `nothing may get wider, higher or move: ${what}`)
    const level = icon.y + icon.height / 2 - (at.y + at.height / 2)
    assert.ok(Math.abs(level) <= 1, `the icon must be level with the message: ${what}, ${level}`)
    assert.ok(icon.x >= at.x && icon.x + icon.width <= at.x + 56, `and where the message was: ${what}`)
  }
  const conversation = page.locator('.conversation')
  // Older messages come in as soon as somebody gets near the first ones, and then everything is measured anew.
  await until('all of it to be loaded', async () => {
    await conversation.locator('.timeline').evaluate(element => { element.scrollTop = 0 })
    return conversation.getByText('Start of the conversation').isVisible()
  })
  const [withFace, without] = await Promise.all([ids['many lines, a name, reactions and a thread'], ids['one line']].map(async id => {
    const row = conversation.locator(`.message[data-event="${id}"]`)
    return {faces: await row.locator('.face').count(), left: (await row.locator('.bubble').boundingBox()).x}
  }))
  assert.deepEqual([withFace.faces, without], [1, {faces: 0, left: withFace.left}])
  step('of several messages by one person only the first has a face, and all of them are in line')
  for (const [name, id] of Object.entries(ids)) await look(conversation, name, id, 'wide')
  await conversation.getByRole('link', {name: /1 reply/}).click()
  const thread = page.getByRole('region', {name: 'Thread', exact: true})
  await thread.getByText('Is it readable?').waitFor()
  await thread.getByText('Start of the thread').waitFor()
  for (const [name, id] of Object.entries(ids)) await look(conversation, name, id, 'beside a thread')
  await look(thread, 'its first message', ids['many lines, a name, reactions and a thread'], 'in a thread')
  step('the icon of a swiped message is level with it, and nothing around it moves')
}
