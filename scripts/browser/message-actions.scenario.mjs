// The menu on a message, panels, and sending when the server is busy.
import assert from 'node:assert/strict'
import {inConversation, menuOf, openRoom, plainText, until} from './fixture.mjs'

/** Holds a finger on the screen for real, so the browser sends everything that follows from it. */
const hold = async (context, page, target, ms) => {
  const {x, y} = await target.boundingBox()
  const devtools = await context.newCDPSession(page)
  await devtools.send('Input.dispatchTouchEvent', {type: 'touchStart', touchPoints: [{x: x + 10, y: y + 10}]})
  await new Promise(resolve => setTimeout(resolve, ms)) // eslint-disable-line tests/no-waiting -- the finger stays there
  await devtools.send('Input.dispatchTouchEvent', {type: 'touchEnd', touchPoints: []})
}

export const run = async ({browserName, context, page, gate, app, alice, bob, roomId, signIn, unlock, step, shot}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Secret plans/)
  const newest = text => until(`Bob to read “${text}”`, () => bob.getRoom(roomId).getLiveTimeline().getEvents().find(e => e.getContent().body === text))
  const send = page.getByRole('button', {name: 'Send'})
  const box = page.getByLabel('Message', {exact: true})
  await box.fill('first thoughts')
  await send.click()
  const received = await newest('first thoughts')
  await bob.sendTextMessage(roomId, 'a friend’s words')
  await inConversation(page, 'a friend’s words').waitFor()

  await box.fill('a draft')
  await (await menuOf(page, 'first thoughts')).getByRole('button', {name: 'Edit'}).click()
  assert.equal(await box.inputValue(), 'first thoughts')
  assert.ok(await box.evaluate(element => element === document.activeElement), 'the text box must be ready for typing')
  await shot('editing')
  await box.fill('second thoughts')
  await send.click()
  await inConversation(page, 'second thoughts').waitFor()
  assert.equal(await box.inputValue(), 'a draft', 'the draft must come back')
  await until('Bob to see the edit', () => bob.getRoom(roomId).findEventById(received.getId())?.getContent().body === 'second thoughts')
  if (browserName === 'chromium') { // the only one that lets a test touch the screen for real
    await hold(context, page, page.locator('.bubble', {hasText: 'a friend’s words'}), 600)
    await page.getByRole('dialog').getByRole('button', {name: 'Copy text'}).waitFor()
    await new Promise(resolve => setTimeout(resolve, 100)) // eslint-disable-line tests/no-waiting -- nothing says that the lifted finger did nothing
    assert.ok(await page.getByRole('dialog').isVisible(), 'lifting the finger must not close the menu')
    assert.equal(await page.locator('.reactions').count(), 0, 'or press what appeared under it')
    await page.keyboard.press('Escape')
  }
  await box.fill('')
  await box.fill('sent by mistake')
  await send.click()
  await until('the mistake to arrive', () => page.locator('.message[data-status=sent]', {hasText: 'sent by mistake'}).count())
  const menu = await menuOf(page, 'sent by mistake')
  assert.equal((await menu.locator('ul button').allInnerTexts()).at(-1).split('\n')[0], 'Delete for everyone', 'what can’t be undone comes last')
  await menu.locator('.quote', {hasText: 'sent by mistake'}).getByText('You', {exact: true}).waitFor()
  await shot('menu')
  page.once('dialog', dialog => dialog.accept())
  await menu.getByRole('button', {name: 'Delete for everyone'}).click()
  await page.locator('.bubble', {hasText: 'sent by mistake'}).waitFor({state: 'detached'})
  assert.equal(await (await menuOf(page, 'a friend’s words')).getByRole('button', {name: 'Edit'}).count(), 0, 'only your own messages can be edited')
  await page.keyboard.press('Escape')
  step('your own messages can be edited and deleted from a long press')

  await bob.setDisplayName('Someone whose name goes on for longer than any line has room for')
  await plainText(bob, roomId, 'a long story, '.repeat(60))
  const about = (await menuOf(page, 'a long story')).locator('.quote')
  const [warning, quote] = await Promise.all([about.getByText('Not encrypted').boundingBox(), about.boundingBox()])
  assert.ok(warning.y + warning.height <= quote.y + quote.height && quote.height < 100, `The quote stays short, with its warning: ${JSON.stringify([warning, quote])}`)
  await shot('menu-warning')
  await page.keyboard.press('Escape')
  step('the menu says which message it’s for, with its warning')

  gate.sendsToRefuse = 2
  await box.fill('sent while the server says to slow down')
  await send.click()
  await page.getByText('Not sent yet. Trying again…').waitFor()
  await until('a message to get through a busy server', () => bob.getRoom(roomId).getLiveTimeline().getEvents()
    .some(e => e.getContent().body === 'sent while the server says to slow down'))
  assert.equal(gate.sendsToRefuse, 0)
  step('a message keeps trying while the server asks to slow down')

  await page.getByRole('heading', {name: 'Secret plans'}).getByRole('link').click()
  await page.getByRole('region', {name: 'About'}).getByText(bob.getUserId()).waitFor()
  await shot('about')
  await bob.sendTextMessage(roomId, 'sent while the panel is open')
  await page.getByRole('button', {name: 'Back to the conversation'}).click()
  await inConversation(page, 'sent while the panel is open').waitFor()
  await page.goBack()
  await page.getByRole('link', {name: /Secret plans/}).click()
  await page.getByRole('heading', {name: 'Secret plans'}).getByRole('link').click()
  await page.getByRole('region', {name: 'About'}).waitFor()
  await page.goBack()
  await box.waitFor()
  await page.getByRole('region', {name: 'About'}).waitFor({state: 'detached'})
  step('a panel opens over the room, and the back button closes it')

  await bob.sendEvent(roomId, 'org.matrix.msc3381.poll.start', {
    'org.matrix.msc3381.poll.start': {question: {'org.matrix.msc1767.text': 'Where?'}, kind: 'org.matrix.msc3381.poll.disclosed', max_selections: 1,
      answers: [{id: 'a', 'org.matrix.msc1767.text': 'Here'}, {id: 'b', 'org.matrix.msc1767.text': 'There'}]},
    'org.matrix.msc1767.text': 'Where?',
  })
  await page.getByText('A poll achat can’t show yet.').waitFor()
  step('what achat can’t show leaves a trace')

  const {event_id: root} = await bob.sendTextMessage(roomId, 'the root of a thread')
  await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.text', body: 'a reply in the thread',
    'm.relates_to': {rel_type: 'm.thread', event_id: root, is_falling_back: true, 'm.in_reply_to': {event_id: root}}})
  await page.locator('.message', {hasText: 'the root of a thread'}).getByRole('link', {name: /1 reply/}).waitFor()
  step('replies in a thread aren’t lost')

  await alice.setDisplayName('Friend')
  await bob.setDisplayName('Friend')
  await bob.sendTextMessage(roomId, 'which friend is this?')
  await page.locator('.sender', {hasText: `Friend (${bob.getUserId()})`}).last().waitFor()
  step('two people with the same name are told apart')

  const {room_id: invitedTo} = await bob.createRoom({name: 'New here', invite: [alice.getUserId()]})
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await page.getByRole('link', {name: /New here/}).click()
  await page.getByText(/invited you/).waitFor()
  await page.getByRole('main').getByRole('button', {name: 'Accept'}).click()
  await box.waitFor()
  await bob.sendTextMessage(invitedTo, 'welcome')
  await inConversation(page, 'welcome').waitFor()
  step('an invitation can be opened and accepted')
}
