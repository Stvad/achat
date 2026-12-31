// An extension that hears of new messages: in the open conversation and elsewhere, once each, and not of old ones.
import assert from 'node:assert/strict'
import {openRoom, until} from './fixture.mjs'

const CODE = `/** @name Hears */
export default ({newMessagesFacet, roomStatusFacet, React: {createElement: h, useState, useEffect}}) => {
  const heard = []
  let draw = () => {}
  return [
    newMessagesFacet.of({id: 'hears/all', hear: ({text}) => { heard.push(text); draw() }}),
    roomStatusFacet.of({id: 'hears/shown', Component: () => {
      const [, again] = useState(0)
      useEffect(() => { draw = () => again(n => n + 1) }, [])
      return h('p', {id: 'heard'}, 'Heard: ' + heard.join(', '))
    }}),
  ]
}`

export const run = async ({page, app, gate, alice, bob, roomId: secret, signIn, unlock, step, shot}) => {
  const {room_id: other} = await bob.createRoom({name: 'Elsewhere', invite: [alice.getUserId()]})
  await alice.joinRoom(other)
  await page.goto(app)
  await signIn()
  await unlock()
  // The engine tells of a new message only after it has asked the server for those around it.
  const lookedAt = new Set()
  gate.meddle = ({path, ended}) => {
    const [, id] = /\/context\/([^?]+)/.exec(path) ?? []
    if (id) void ended.then(() => lookedAt.add(decodeURIComponent(id)))
  }
  // Encrypted, so only once he knows of this device.
  const {event_id: before} = await bob.sendTextMessage(secret, 'from before')
  const {event_id: event} = await bob.sendEvent(secret, 'm.room.message', {msgtype: 'm.notice', body: 'Added', 'dev.achat.extension': {source: CODE}})
  await alice.sendStateEvent(secret, 'dev.achat.room.extension', {event}, 'hears')
  await openRoom(page, /Secret plans/)
  await until('achat to have told of the one from before', () => lookedAt.has(before))
  gate.meddle = null
  await page.getByRole('link', {name: 'This conversation has an extension'}).click()
  await page.getByRole('button', {name: 'Turn on'}).click()
  await page.getByRole('status').getByText('On.', {exact: true}).waitFor()
  await page.getByRole('button', {name: 'Back to the conversation'}).click()
  const heard = () => page.locator('#heard').innerText()
  assert.equal(await heard(), 'Heard:')
  await bob.sendTextMessage(secret, 'one')
  await until('the first', async () => (await heard()).includes('one'))
  await bob.sendTextMessage(other, 'not here')
  await bob.sendTextMessage(secret, 'two')
  await until('the second', async () => (await heard()).includes('two'))
  // The engine asks the server about each. By the time that's answered, someone who is looking has read it.
  let [asked, answer] = [0, () => {}]
  const answered = new Promise(resolve => { answer = resolve })
  gate.meddle = ({path}) => path.includes('/context/') && ++asked && {before: () => answered}
  let slowly
  const isRead = page.waitForResponse(async answer => slowly && answer.url().includes('simplified_msc3575') && /"m\.receipt".*"m\.read/s.test(await answer.text()) && (await answer.text()).includes(slowly))
  slowly = (await bob.sendTextMessage(secret, 'slowly')).event_id
  await isRead
  await until('the engine to ask', () => asked > 0)
  assert.equal((await heard()).includes('slowly'), false, 'or this says nothing')
  gate.meddle = null
  answer()
  await until('one that’s read before the engine knows enough about it', async () => (await heard()).includes('slowly'))
  // The engine tells of reactions in the same way, once they notify (src/chat/reactionRule.ts).
  const me = alice.getUserId()
  await alice.http.authedRequest('PUT', '/pushrules/global/override/dev.achat.reactions', undefined, {actions: ['notify'], conditions: [
    {kind: 'event_match', key: 'type', pattern: 'm.reaction'}, {kind: 'event_property_is', key: 'content.dev\\.achat\\.reacts_to', value: me}]})
  const {event_id: mine} = await alice.sendTextMessage(secret, 'said by Alice')
  await page.locator('.message', {hasText: 'said by Alice'}).waitFor()
  await bob.sendEvent(secret, 'm.reaction', {'m.relates_to': {rel_type: 'm.annotation', event_id: mine, key: '👍'}, 'dev.achat.reacts_to': me})
  await page.locator('.message', {hasText: 'said by Alice'}).getByRole('button', {name: /^👍 1/}).waitFor()
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await bob.sendTextMessage(secret, 'three')
  await page.getByRole('link', {name: /Secret plans/}).getByText('three').waitFor()
  await openRoom(page, /Secret plans/)
  await page.locator('.message', {hasText: 'three'}).waitFor()
  await until('the third', async () => (await heard()).includes('three'))
  assert.equal(await heard(), 'Heard: one, two, slowly, three')
  await shot('heard')
  await page.reload()
  await openRoom(page, /Secret plans/)
  await page.locator('.message', {hasText: 'three'}).waitFor()
  await page.getByText('Heard:').waitFor() // it runs again
  await bob.sendTextMessage(secret, 'four')
  await until('the next one after starting again', async () => (await heard()).includes('four'))
  assert.equal(await heard(), 'Heard: four', 'nothing that was there before')
  step('it hears of each new message in its conversation once, open or not, also where it’s encrypted, and of no old one or reaction')
}
