// Pages about a conversation, which are beside it where there's space.
import assert from 'node:assert/strict'
import {inConversation, openRoom, plainText, until} from './fixture.mjs'

export const run = async ({page, app, alice, bob, signIn, step, shot}) => {
  const {room_id: id} = await alice.createRoom({name: 'Lake house', invite: [bob.getUserId()]})
  await bob.joinRoom(id)
  for (let i = 1; i <= 40; i++) await plainText(bob, id, `line ${i}.`)
  const {event_id: root} = await bob.sendTextMessage(id, 'Who brings the boat?')
  await bob.sendEvent(id, 'm.room.message', {msgtype: 'm.text', body: 'I do', 'm.relates_to': {rel_type: 'm.thread', event_id: root}})

  await page.setViewportSize({width: 1280, height: 800})
  await page.goto(app)
  await signIn()
  await openRoom(page, /Lake house/)
  await inConversation(page, 'Who brings the boat?').waitFor()

  const about = page.getByRole('region', {name: 'About'})
  const threads = page.getByRole('region', {name: 'Threads', exact: true})
  const thread = page.getByRole('region', {name: 'Thread', exact: true})
  const conversation = page.locator('.conversation')
  const box = conversation.getByLabel('Message', {exact: true})
  const place = where => where.boundingBox()
  const areBeside = async other => {
    const [left, right] = [await place(conversation), await place(other)]
    assert.equal(Math.round(left.x + left.width), Math.round(right.x), 'each needs a place of its own')
    assert.equal(Math.round(right.x + right.width), 1280)
  }
  const openAbout = () => conversation.getByRole('heading', {name: 'Lake house'}).getByRole('link').click()

  await openAbout()
  await about.getByText('2 in this room').waitFor()
  await areBeside(about)
  await box.fill('while I read about it')
  await conversation.getByRole('button', {name: 'Send'}).click()
  await until('Bob to read it', () => bob.getRoom(id).getLiveTimeline().getEvents().some(event => event.getContent().body === 'while I read about it'))
  await bob.sendTextMessage(id, 'I see it')
  await inConversation(page, 'I see it').waitFor()
  await until('it to count as read', () => bob.getRoom(id).getEventReadUpTo(alice.getUserId()) === bob.getRoom(id).getLiveTimeline().getEvents().findLast(event => event.getContent().body === 'I see it')?.getId())
  assert.ok(await about.isVisible())
  await shot('about')
  step('the page about a chat is beside it, where one can go on reading and writing')

  await about.getByRole('link', {name: 'Threads'}).click()
  await areBeside(threads)
  await shot('threads')
  await threads.getByRole('link', {name: /Who brings the boat/}).click()
  await thread.getByText('I do').waitFor()
  await areBeside(thread)
  const before = await place(thread)
  await page.evaluate(() => { location.hash += '/about' }) // as from something in the thread
  await about.waitFor()
  assert.deepEqual(await place(about), before, 'it takes the place of the thread')
  assert.equal(await page.evaluate(() => { document.querySelector('.thread textarea').focus(); return document.activeElement.closest('.thread') === null }), true, 'nobody writes in what they can’t see')
  await page.goBack()
  await about.waitFor({state: 'detached'})
  step('the list of threads leads to one in the same place, and other pages cover only that')

  await page.goto(`${app}/#/room/${encodeURIComponent(id)}`)
  await thread.waitFor({state: 'detached'})
  await openAbout()
  await about.waitFor()
  await box.focus()
  await page.keyboard.press('Escape')
  assert.ok(await about.isVisible(), 'Escape belongs to the conversation while someone writes there')
  await page.keyboard.press('F6')
  await until('the focus in the page', () => about.evaluate(element => element.contains(document.activeElement)))
  await page.keyboard.press('Escape')
  await about.waitFor({state: 'detached'})
  await until('the focus in the text box', () => box.evaluate(element => element === document.activeElement))
  step('keys reach both, and Escape closes the page only from there')

  await openAbout()
  await about.waitFor()
  await page.setViewportSize({width: 1000, height: 800})
  assert.deepEqual(await place(about), await place(conversation), 'without the space it covers the conversation')
  await page.setViewportSize({width: 390, height: 844})
  assert.equal((await place(about)).width, 390)
  await about.getByRole('button', {name: 'Back to the conversation'}).click()
  await about.waitFor({state: 'detached'})
  step('on a narrower screen it covers the conversation, as before')
}
