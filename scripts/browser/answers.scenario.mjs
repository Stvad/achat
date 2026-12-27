// An extension that answers by itself: only once that's allowed, marked for everyone, in the same thread, and never a program.
import assert from 'node:assert/strict'
import {openRoom, plainText, sendInThread, until} from './fixture.mjs'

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
  const {event_id: root} = await bob.sendTextMessage(roomId, 'a thread')
  const {event_id: inThread} = await sendInThread(bob, roomId, root, 'here too?')
  await until('the second answer', () => answers().length === 2)
  await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.text', body: '* and this?', 'm.new_content': {msgtype: 'm.text', body: 'and this?'}, 'm.relates_to': {rel_type: 'm.replace', event_id: inThread}})
  assert.equal(answers()[1].thread, root)
  await page.getByRole('link', {name: /2 replies/}).click()
  await page.getByRole('region', {name: 'Thread'}).getByText('Sent by your extension “Away”').waitFor()
  await page.getByRole('region', {name: 'Thread'}).getByText('and this?').waitFor()
  await page.getByRole('region', {name: 'Thread'}).getByRole('button', {name: 'Back to the conversation'}).click()
  assert.equal(answers().length, 2, 'and nothing else was')
  step('it answers in the thread, and never a program, an edit, or what the server could have made up')

  await offer('never')
  await page.getByRole('link', {name: 'An extension of this conversation has changed'}).click()
  await extensions.getByText('This is a new version').waitFor()
  await extensions.getByRole('button', {name: 'Turn on'}).click()
  await extensions.getByRole('status').getByText('On.', {exact: true}).waitFor()
  await extensions.getByRole('button', {name: 'Let it answer by itself…'}).waitFor()
  await bob.sendTextMessage(roomId, 'still there?')
  await extensions.getByText('It wanted to answer a message by itself').waitFor()
  assert.equal(answers().some(({body}) => body === 'never'), false)
  step('new code has to be allowed again')
}
