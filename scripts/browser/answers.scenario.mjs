// An extension that answers by itself: only once that's allowed, marked for everyone, in the same thread, and never a program.
import assert from 'node:assert/strict'
import {openRoom, plainText, receiptsIn, sendInThread, until} from './fixture.mjs'

const code = words => `/** @name Away */
export default ({newMessagesFacet}) => newMessagesFacet.of({id: 'away/answer', hear: ({text}, {answer}) => { if (text.endsWith('?')) answer('${words}').catch(() => {}) }})`

export const run = async ({page, alice, bob, app, roomId, signIn, unlock, step, shot}) => {
  await page.goto(app)
  await signIn()
  await unlock()
  await bob.sendTextMessage(roomId, 'from before') // encrypted, so only once he knows of this device
  const offer = async words => {
    const {event_id: event} = await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.notice', body: 'Added', 'dev.achat.extension': {source: code(words)}})
    await alice.sendStateEvent(roomId, 'dev.achat.room.extension', {event}, 'away')
  }
  await offer('at six')
  await openRoom(page, /Secret plans/)
  const extensions = page.getByRole('region', {name: 'Extensions'})
  const toExtensions = () => page.goto(`${app}/#/room/${encodeURIComponent(roomId)}/extensions`)
  const back = () => page.getByRole('button', {name: 'Back to the conversation'}).click()
  await toExtensions()
  await extensions.getByRole('button', {name: 'Turn on'}).click()
  await extensions.getByRole('status').getByText('On.', {exact: true}).waitFor()

  const answers = () => bob.getRoom(roomId).getLiveTimeline().getEvents().filter(event => event.getSender() === alice.getUserId() && event.getContent()['dev.achat.by_extension']).map(event => ({...event.getContent(), thread: event.getWireContent()['m.relates_to']?.event_id}))
  await bob.sendTextMessage(roomId, 'when do you come?')
  await extensions.getByText('It wanted to answer a message by itself').waitFor()
  assert.deepEqual(answers(), [])
  await extensions.getByRole('button', {name: 'Let it answer by itself…'}).click()
  const question = extensions.getByRole('group', {name: 'May it answer by itself?'})
  await question.getByText('Let “Away” answer by itself in “Secret plans”?').waitFor()
  await shot('question')
  await question.getByRole('button', {name: 'Allow'}).click()
  await extensions.getByText('Answers by itself in Secret plans, on this device').waitFor()
  await shot('allowed')
  await back()
  await bob.sendTextMessage(roomId, 'and now?')
  await until('the answer', () => answers().length === 1)
  assert.deepEqual([answers()[0].body, answers()[0].msgtype], ['at six', 'm.notice'])
  await page.locator('.message.mine', {hasText: 'at six'}).getByText('Sent by your extension “Away”').waitFor()
  await shot('answered')
  step('an extension answers by itself only once that was allowed, and everyone can see that it did')

  await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.notice', body: 'am I a program?'})
  await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.text', body: 'and I?', 'dev.achat.by_extension': {name: 'Bob’s'}})
  await page.locator('.message', {hasText: 'and I?'}).waitFor()
  await plainText(bob, roomId, 'not encrypted?') // which the server can make up
  await page.locator('.message', {hasText: 'not encrypted?'}).waitFor()
  // A reaction to her message notifies (src/chat/reactionRule.ts), and the engine says of it what it says of messages.
  const me = alice.getUserId()
  await alice.http.authedRequest('PUT', '/pushrules/global/override/dev.achat.reactions', undefined, {actions: ['notify'], conditions: [
    {kind: 'event_match', key: 'type', pattern: 'm.reaction'}, {kind: 'event_property_is', key: 'content.dev\\.achat\\.reacts_to', value: me}]})
  const mine = bob.getRoom(roomId).getLiveTimeline().getEvents().find(event => event.getSender() === me && event.getContent().body === 'at six').getId()
  await bob.sendEvent(roomId, 'm.reaction', {'m.relates_to': {rel_type: 'm.annotation', event_id: mine, key: 'really?'}, 'dev.achat.reacts_to': me})
  await page.locator('.message.mine', {hasText: 'at six'}).getByRole('button', {name: /^really\? 1/}).waitFor()
  const {event_id: root} = await bob.sendTextMessage(roomId, 'a thread')
  const {event_id: inThread} = await sendInThread(bob, roomId, root, 'here too?')
  await until('the second answer', () => answers().length === 2)
  await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.text', body: '* and this?', 'm.new_content': {msgtype: 'm.text', body: 'and this?'}, 'm.relates_to': {rel_type: 'm.replace', event_id: inThread}})
  assert.equal(answers()[1].thread, root)
  await page.getByRole('link', {name: /2 replies/}).click()
  await page.getByRole('region', {name: 'Thread'}).getByText('Sent by your extension “Away”').waitFor()
  await page.getByRole('region', {name: 'Thread'}).getByText('and this?').waitFor()
  const untilRead = thread => until('the thread to count as read', async () => Object.values((await receiptsIn(alice, roomId))).some(kinds => Object.values(kinds['m.read']?.[alice.getUserId()] ?? {}).includes(thread)))
  await untilRead(root)
  await page.getByRole('region', {name: 'Thread'}).getByRole('button', {name: 'Back to the conversation'}).click()
  await page.getByRole('link', {name: /2 replies/}).filter({hasNotText: 'new'}).waitFor()
  assert.equal(answers().length, 2, 'and nothing else was')
  step('it answers in the thread, and never a program, an edit, a reaction, or what the server could have made up')

  await page.getByRole('link', {name: 'Back to rooms'}).click()
  const row = page.getByRole('link', {name: /Secret plans/})
  const {event_id: other} = await bob.sendTextMessage(roomId, 'please call me')
  await row.getByLabel('1 unread').waitFor()
  const {event_id: last} = await bob.sendTextMessage(roomId, 'when are you back?')
  await until('the third answer', () => answers().length === 3)
  await row.getByText('You (extension): at six').waitFor()
  await shot('listed')
  await row.getByLabel('2 unread').waitFor()
  await sendInThread(bob, roomId, other, 'or tomorrow?')
  await until('the fourth answer', () => answers().length === 4)
  await row.getByLabel('3 unread').waitFor()
  await page.reload()
  // The engine saves what's new in a thread that nobody has opened only after two seconds. Until the room is open, that one can be missing.
  await row.getByLabel(/^[23] unread/).waitFor()
  await openRoom(page, /Secret plans/)
  await page.locator('.unread-line').waitFor()
  await page.getByRole('link', {name: /2 replies/}).filter({hasText: '1 new'}).waitFor()
  // If the link still moves, Playwright would scroll it to the lower edge, and the conversation wouldn't be at its end after the thread.
  await page.getByRole('link', {name: /2 replies/}).last().click({scroll: 'none'})
  await page.getByRole('region', {name: 'Thread'}).getByText('or tomorrow?').waitFor()
  await untilRead(other)
  await page.getByRole('region', {name: 'Thread'}).getByRole('button', {name: 'Back to the conversation'}).click()
  // As above: whoever leaves at once hasn't read it. An answer can be the last there, and its receipt then stands for both.
  await until('the conversation to count as read', async () => {
    const receipts = await receiptsIn(alice, roomId)
    const ids = bob.getRoom(roomId).getLiveTimeline().getEvents().map(event => event.getId())
    return ids.slice(ids.indexOf(last)).some(id => { const read = receipts[id]?.['m.read']?.[alice.getUserId()]; return read && read.thread_id !== other })
  })
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await until('it to be read, once somebody looked', async () => await row.getByLabel(/unread/).count() === 0)
  await openRoom(page, /Secret plans/)
  step('an answer doesn’t count as having read what was written before it')

  await offer('never')
  await page.getByRole('link', {name: 'An extension of this conversation has changed'}).click()
  await extensions.getByText('This is another version').waitFor()
  await extensions.getByRole('button', {name: /^(Update|Use this one)$/}).click()
  await extensions.getByRole('status').getByText('On.', {exact: true}).waitFor()
  await extensions.getByRole('button', {name: 'Let it answer by itself…'}).waitFor()
  await bob.sendTextMessage(roomId, 'still there?')
  await extensions.getByText('It wanted to answer a message by itself').waitFor()
  assert.equal(answers().some(({body}) => body === 'never'), false)
  step('new code has to be allowed again')
}
