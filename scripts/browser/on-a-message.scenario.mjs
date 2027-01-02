// What a hand does to a message: the bar under a mouse, swiping, tapping twice and holding it. What each does has fast tests. Here it's where things
// are meanwhile, what has the focus, and what a browser makes of a real finger.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {account, inTens, onScreen, openRoom, plainText, until} from './fixture.mjs'

export const everyFewHours = 'places and pixels: what each of these does has fast tests, and is in the menu, too'

const TYPED = 'It has the path behind the mill, which isn’t in any of the new ones. We could try that on Saturday if it’s dry'

export const run = async ({page, app, alice, bob, homeserver, browserName, signIn, step, shot}) => {
  const jonas = await account(homeserver, `jonas-${alice.getUserIdLocalpart()}`)
  const {room_id: room} = await alice.createRoom({name: 'Lake weekend', preset: 'public_chat', invite: [bob.getUserId()]})
  await Promise.all([bob.joinRoom(room), fetch(`${homeserver}/_matrix/client/v3/join/${encodeURIComponent(room)}`, {method: 'POST', headers: {Authorization: `Bearer ${jonas.getAccessToken()}`}, body: '{}'})])
  const say = async (who, body, more) => (await (await plainText(who, room, body, more)).json()).event_id
  await inTens(10, i => say(jonas, `Packing list, part ${i + 1}`))
  const {content_uri: url} = await bob.uploadContent(readFileSync('public/icon-512.png'), {type: 'image/png'})
  const ids = {
    'many lines, a name, reactions and a thread': await say(bob, 'This is what we’re driving five hours for, and none of us has ever been there. '.repeat(4)),
    'one line': await say(bob, 'Saturday?'),
    'a picture': await say(bob, 'map.png', {msgtype: 'm.image', url, info: {mimetype: 'image/png', w: 512, h: 512}}),
    'one line with a name': await say(jonas, 'Yes!'),
    'one’s own': await say(alice, 'Who brings the stove? '.repeat(9)),
    'one’s own, with more below than it’s wide': await say(alice, 'Me'),
  }
  const [first, second, , , , last] = Object.values(ids)
  await Promise.all([
    ...[bob, jonas].flatMap(who => [[first, '👍'], ...['👍', '🎉', '🔥'].map(key => [last, key])].map(([event_id, key]) => fetch(`${homeserver}/_matrix/client/v3/rooms/${encodeURIComponent(room)}/send/m.reaction/${crypto.randomUUID()}`, {
      method: 'PUT', headers: {Authorization: `Bearer ${who.getAccessToken()}`}, body: JSON.stringify({'m.relates_to': {rel_type: 'm.annotation', event_id, key}}),
    }))),
    say(jonas, 'Is it readable?', {'m.relates_to': {rel_type: 'm.thread', event_id: first}}),
  ])

  await page.setViewportSize({width: 1280, height: 800})
  await page.goto(app)
  await signIn()
  await openRoom(page, /Lake weekend/)
  const conversation = page.locator('.conversation')
  const around = row => row.evaluate(element => {
    const timeline = element.closest('.timeline')
    const {clientWidth, clientHeight, scrollWidth, scrollHeight, scrollTop} = timeline
    return {clientWidth, clientHeight, scrollWidth, scrollHeight, scrollTop, tops: [...timeline.querySelectorAll('.bubble')].map(bubble => bubble.getBoundingClientRect().top)}
  })
  const swipe = async (where, name, id) => {
    const row = where.locator(`.message[data-event="${id}"]`)
    const bubble = row.locator('.bubble')
    await row.scrollIntoViewIfNeeded()
    await until('it to stay where it is', async () => {
      const {y} = await bubble.boundingBox()
      await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve))))
      return (await bubble.boundingBox()).y === y
    })
    const [still, at] = [await around(row), await bubble.boundingBox()]
    assert.equal(still.scrollWidth, still.clientWidth, name)
    const pointer = (type, dx) => bubble.dispatchEvent(type, {pointerType: 'touch', isPrimary: true, clientX: at.x + dx, clientY: at.y})
    await pointer('pointerdown', 0)
    for (const dx of [20, 75]) await pointer('pointermove', dx)
    await row.and(page.locator('[data-swipe=ready]')).waitFor()
    await shot(`swiped-${name}`.replace(/[^a-z]+/g, '-'))
    const swiping = await around(row)
    const icon = await row.locator('.swipe-icon path').boundingBox()
    await pointer('pointercancel', 75)
    await row.and(page.locator('[data-swipe]')).waitFor({state: 'detached'})
    await bubble.evaluate(element => Promise.all(element.getAnimations().map(({finished}) => finished)))
    assert.deepEqual(swiping, still, `nothing may get wider, higher or move: ${name}`)
    const level = icon.y + icon.height / 2 - (at.y + at.height / 2)
    assert.ok(Math.abs(level) <= 1, `the icon must be level with the message: ${name}, ${level}`)
    assert.ok(icon.x >= at.x && icon.x + icon.width <= at.x + 56, `and where the message was: ${name}`)
  }
  // Older messages come in as soon as somebody gets near the first ones, and then everything is measured anew.
  await until('all of it to be loaded', async () => {
    await conversation.locator('.timeline').evaluate(element => { element.scrollTop = 0 })
    return conversation.getByText('Start of the conversation').isVisible()
  })
  const [withFace, without] = await Promise.all([first, second].map(async id => {
    const row = conversation.locator(`.message[data-event="${id}"]`)
    return {faces: await row.locator('.face').count(), left: (await row.locator('.bubble').boundingBox()).x}
  }))
  assert.deepEqual([withFace.faces, without], [1, {faces: 0, left: withFace.left}])
  step('of several messages by one person only the first has a face, and all of them are in line')

  for (const [name, id] of Object.entries(ids)) await swipe(conversation, name, id)
  await conversation.getByRole('link', {name: /1 reply/}).click()
  const thread = page.getByRole('region', {name: 'Thread', exact: true})
  await thread.getByText('Is it readable?').waitFor()
  await thread.getByText('Start of the thread').waitFor()
  await swipe(thread, 'the first of a thread', first)
  const leaveThread = async () => {
    await thread.getByRole('button', {name: 'Back to the conversation'}).click()
    await thread.waitFor({state: 'detached'})
  }
  await leaveThread()
  step('the icon of a swiped message is level with it, and nothing around it moves')

  await say(bob, 'One more thing')
  const map = await say(bob, 'Also, I found the old map') // so without his name over it, where the bar is
  const messageOf = text => conversation.locator('.message', {hasText: text})
  await messageOf('the old map').waitFor()
  const box = conversation.getByLabel('Message', {exact: true})
  await box.fill(TYPED)
  await page.getByRole('button', {name: 'Send', exact: true}).click()
  await messageOf('behind the mill').and(page.locator('.mine[data-status=sent]')).waitFor()
  const bar = page.locator('.message-bar')
  const away = () => page.mouse.move(5, 5)
  await page.evaluate(() => {
    window.heard = []
    addEventListener('pointermove', ({pointerType, buttons, screenX, screenY, target}) => {
      window.heard = [...window.heard.slice(-7), `${pointerType} ${buttons} at ${screenX},${screenY} on ${target.closest('.message') ? 'a message' : target.className || target.localName}`]
    }, true)
  })
  /** Like a hand, which goes on moving. A single move can come while the messages are on their way to another place, such as right after
   *  the window's size changed, and what only comes to be under a still mouse gets no bar. */
  const pointAt = async text => {
    const [message, tried] = [conversation.getByRole('listitem').getByText(text).first(), []]
    await until(`the bar at “${text}”`, async () => {
      const x = 5 + tried.length % 2
      await message.hover({position: {x, y: 5}})
      tried.push(x)
      return messageOf(text).first().locator('.message-bar').waitFor({timeout: 500}).then(() => true, () => false)
    }).catch(async error => { throw new Error(`${error.message}. The page heard of the mouse: ${await page.evaluate(() => window.heard.join(', '))}`) })
    if (tried.length > 1) step(`(the bar at “${text}” took ${tried.length} moves)`)
  }

  /** Waits until a click on the button for the menu would get there, and goes on doing so for a moment, with as many more buttons as extensions add. After the window's
   *  size changed, the list is on its way to another place for a while. Then the bar can go, or be under what lies over the list. */
  const menuStaysInReach = (text, more, when) => until(`the menu to stay in reach, ${when}`, async () => {
    const itsBar = messageOf(text).first().locator('.message-bar')
    if (!await itsBar.count()) await pointAt(text)
    return itsBar.evaluate(async (bar, more) => {
      const [tools, button] = [bar.querySelector('.tools'), bar.querySelector('.more')]
      while (tools.querySelectorAll('.added').length < more) {
        const added = tools.lastElementChild.cloneNode(true)
        added.classList.add('added')
        tools.append(added)
      }
      for (let frames = 0; frames < 10; frames++) {
        const {x, y, width, height} = button.getBoundingClientRect()
        if (!bar.isConnected || ![2, width - 2].every(at => document.elementFromPoint(x + at, y + height / 2) === button)) return false
        await new Promise(requestAnimationFrame)
      }
      return true
    }, more, {timeout: 500})
  })
  await page.setViewportSize({width: 390, height: 844})
  await conversation.locator('.timeline').evaluate(element => { element.scrollTop = element.scrollHeight })
  await page.getByRole('button', {name: 'Go to the newest message'}).waitFor({state: 'detached'}) // it lies over the list, where the bar's menu can be
  for (const text of ['the old map', 'behind the mill']) {
    await pointAt(text)
    await shot(`narrow-${text.replaceAll(' ', '-')}`)
    await menuStaysInReach(text, 9, 'whatever extensions add')
    assert.equal(await conversation.locator('.timeline').evaluate(all => all.scrollWidth - all.clientWidth), 0)
    await shot(`many-${text.replaceAll(' ', '-')}`)
    await away()
  }
  await page.setViewportSize({width: 390, height: 260})
  await until('the message to be right under the day', () => messageOf('the old map').evaluate(message => {
    const [timeline, day] = [message.closest('.timeline'), document.querySelector('.day')]
    const away = message.getBoundingClientRect().top - day.getBoundingClientRect().bottom
    timeline.scrollTop += away
    return Math.abs(away) < 2
  }))
  await pointAt('the old map')
  await shot('under-the-day')
  await menuStaysInReach('the old map', 0, 'over the day that stays at the top')
  await away()
  step('the bar stays inside the conversation, and over the day at its top')

  await page.setViewportSize({width: 1200, height: 760})
  await until('no bar without the mouse', async () => await bar.count() === 0)
  await conversation.locator('.timeline').evaluate(element => { element.scrollTop = element.scrollHeight })
  await pointAt('the old map')
  assert.deepEqual(await bar.getByRole('button').evaluateAll(all => all.map(each => each.getAttribute('aria-label'))),
    ['React with 👍', 'React with ❤️', 'React with 😂', 'React', 'Reply', 'Reply in a thread', 'Message options'])
  await box.focus()
  await page.keyboard.type('Can you')
  /** Alice's, as Bob has them. */
  const reactions = (to = map) => bob.getRoom(room).relations.getChildEventsForEvent(to, 'm.annotation', 'm.reaction')?.getRelations()
    .filter(event => !event.isRedacted() && event.getSender() === alice.getUserId()).map(event => event.getRelation().key) ?? []
  const chipOf = (key, of = map) => conversation.locator(`.message[data-event="${of}"]`).getByRole('button', {name: new RegExp(`^${key} \\d`)})
  await bar.getByRole('button', {name: 'React with ❤️'}).click()
  await chipOf('❤️').waitFor()
  await until('Bob to get it', () => reactions().length === 1)
  await bar.locator('[aria-pressed=true]').waitFor()
  await page.keyboard.type(' bring it?')
  assert.equal(await box.inputValue(), 'Can you bring it?', 'what someone is typing goes on')
  await box.fill('')
  await bar.locator('[aria-pressed=true]').click()
  await chipOf('❤️').waitFor({state: 'detached'})
  await until('the bar to go with its message', async () => await bar.count() === 0)
  await page.mouse.down()
  await page.mouse.up()
  step('one click on an emoji reacts, and another takes that back. What moves under the mouse then gets no bar, or a double click would be for two messages')

  await pointAt('the old map')
  await bar.getByRole('button', {name: 'React', exact: true}).click()
  await page.locator('input:focus').waitFor()
  await page.keyboard.type('tada')
  await page.getByRole('dialog', {name: 'React'}).getByRole('button', {name: /🎉|party popper/i}).click()
  await chipOf('🎉').hover()
  const tip = page.getByRole('tooltip')
  await tip.getByText('You').waitFor()
  assert.equal(await bar.count(), 0, 'it would lie over who reacted')
  await tip.evaluate(tip => Promise.all(tip.getAnimations().map(({finished}) => finished)).then(() => {}))
  const [names, view] = [await tip.boundingBox(), page.viewportSize()]
  assert.ok(names.x >= 0 && names.y >= 0 && names.x + names.width <= view.width && names.y + names.height <= view.height, 'the names must fit the screen')
  await shot('who')
  await pointAt('the old map')
  await bar.getByRole('button', {name: 'Reply', exact: true}).click()
  await page.getByText(/^Replying to/).waitFor()
  await page.keyboard.type('Bring it!')
  await page.getByRole('button', {name: 'Send', exact: true}).click()
  await messageOf('Bring it!').getByText('the old map').waitFor()
  step('all emoji, who reacted and an answer are in reach, and typing goes on in the text box')

  await pointAt('behind the mill')
  await bar.getByRole('button', {name: 'Reply in a thread'}).dblclick({delay: 20})
  await thread.locator('textarea:focus').waitFor()
  assert.equal(await box.inputValue(), '')
  await page.keyboard.type('In the car?')
  await thread.getByRole('button', {name: 'Send'}).click()
  await thread.locator('.message.mine[data-status=sent]', {hasText: 'In the car?'}).hover()
  await thread.getByRole('button', {name: 'Reply', exact: true}).waitFor()
  assert.equal(await thread.getByRole('button', {name: 'Reply in a thread'}).count(), 0, 'it’s in one already')
  await shot('in-thread')
  await leaveThread()
  step('so is an answer in a thread, where typing goes on, also after a double click, and which has no threads of its own')

  if (browserName !== 'chromium') return // the only one in which a test can touch the screen. For the others these would be made-up events, which the fast tests have, too
  await away()
  await page.evaluate(() => {
    Object.assign(window, {taps: [], popped: []})
    for (const type of ['pointerdown', 'pointerup']) addEventListener(type, ({timeStamp, pointerType}) => window.taps.push({type, timeStamp, pointerType}), true)
    new MutationObserver(changes => changes.forEach(({addedNodes}) => addedNodes.forEach(node => { if (node.className === 'popped') window.popped.push(node.textContent) })))
      .observe(document, {subtree: true, childList: true})
  })
  await page.setViewportSize({width: 390, height: 844})
  /** Again if this computer was too slow for quick taps, which then did nothing. */
  const tapQuickly = async (where, times = 2) => {
    await where.scrollIntoViewIfNeeded()
    await onScreen(where)
    await until(`${times} taps, one soon after the other`, async () => {
      await page.evaluate(() => new Promise(resolve => setTimeout(resolve, 450))) // eslint-disable-line tests/no-waiting -- only time ends the row of taps before
      const before = await page.evaluate(() => window.taps.length)
      const {x, y, width, height} = await where.boundingBox()
      for (let i = 0; i < times; i++) await page.touchscreen.tap(x + width / 2, y + height / 2)
      const taps = await page.evaluate(before => window.taps.slice(before), before)
      assert.deepEqual(taps.map(({type, pointerType}) => `${pointerType} ${type}`), Array.from({length: times}, () => ['touch pointerdown', 'touch pointerup']).flat())
      const waits = taps.flatMap(({timeStamp}, i) => (i > 0 && i % 2 === 0 ? [timeStamp - taps[i - 1].timeStamp] : []))
      return waits.every(ms => ms < 400)
    })
  }
  const text = messageOf('five hours').getByText('five hours')
  // What's still to come moves the text, and then the taps would hit what's below it.
  await page.getByRole('button', {name: 'Open map.png'}).waitFor()
  await messageOf('five hours').getByRole('link', {name: /1 reply/}).waitFor()
  await tapQuickly(text)
  await until('Bob to see the heart', () => reactions(first).includes('❤️'))
  assert.deepEqual(await page.evaluate(() => window.popped), ['❤️'])
  assert.equal(await page.evaluate(() => getSelection().toString()), '')
  await page.locator('.popped').waitFor({state: 'detached'})
  await shot('heart')
  await tapQuickly(text)
  await until('the heart to go', () => !reactions(first).length)
  assert.deepEqual(await page.evaluate(() => window.popped), ['❤️'], 'nothing pops up when it’s taken back')
  step('a double tap reacts with a heart, and another one takes it back')

  const short = await say(bob, 'ok')
  const newest = conversation.locator(`.message[data-event="${short}"]`)
  await tapQuickly(newest.getByText('ok'), 5)
  await until('Bob to see it', () => reactions(short).includes('❤️'))
  await conversation.locator(`.message[data-event="${map}"]`).getByText('the old map').dblclick()
  assert.deepEqual(reactions(short), ['❤️'], 'the third tap and those after it did nothing')
  await tapQuickly(newest.getByText('ok'))
  await until('it to go', () => !reactions(short).length)
  assert.deepEqual(reactions(), ['🎉'], 'a mouse selects a word that way')
  step('more quick taps change nothing, though the reaction comes under the finger, and nor do two clicks')

  const devtools = await page.context().newCDPSession(page)
  /** Until `opened` is there, and what the browser makes of the lifted finger has happened. */
  const holdFinger = async (on, opened) => {
    await onScreen(on)
    const {x, y, width, height} = await on.boundingBox()
    await devtools.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x: x + Math.min(width / 2, 100), y: y + Math.min(height / 2, 20)}]})
    await opened.waitFor()
    await devtools.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []})
    await page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
    assert.ok(await opened.isVisible(), 'lifting the finger must not close the menu')
  }
  const closes = async sheet => {
    await page.keyboard.press('Escape')
    await sheet.waitFor({state: 'detached'})
  }
  await say(bob, 'Big Ben', {msgtype: 'm.location', geo_uri: 'geo:51.5007,-0.1246;u=35'})
  const place = page.locator('.message a.place')
  const ofMessage = page.getByRole('dialog', {name: 'Message options'})
  await place.waitFor()
  await holdFinger(place, ofMessage)
  await ofMessage.getByRole('button', {name: 'Copy coordinates'}).waitFor()
  assert.equal(page.context().pages().length, 1, 'holding a place must not open the map')
  await closes(ofMessage)
  await holdFinger(newest.getByText('ok'), ofMessage)
  assert.deepEqual(reactions(short), [], 'nor press what appeared under it')
  await closes(ofMessage)
  const who = page.getByRole('dialog', {name: 'Who reacted'})
  await chipOf('👍', last).scrollIntoViewIfNeeded()
  await holdFinger(chipOf('👍', last), who)
  await who.getByText(/👍\s*.*jonas/).waitFor()
  assert.deepEqual(reactions(last), [], 'nor add one of hers')
  await closes(who)
  await page.goto(`${app}/#/`)
  const ofRoom = page.getByRole('dialog', {name: 'Room options'})
  await holdFinger(page.getByRole('link', {name: /Lake weekend/}), ofRoom)
  assert.ok(!page.url().includes('room'), 'a long press must not open the room')
  step('holding a finger on a room, a message, a reaction or a place shows what there is to it, and lifting it does nothing more')
}
