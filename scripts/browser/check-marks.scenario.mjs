// How far what you wrote got: check marks in a chat with one person, and the faces of who has read it in a group.
import assert from 'node:assert/strict'
import {device, openRoom, plainText, post, sendInThread, until} from './fixture.mjs'

export const run = async ({page, context, app, homeserver, me, alice, bob, signIn, unlock, step, shot}) => {
  const [bobId, cleo] = [bob.getUserId(), await device(homeserver, `cleo-of-${me}`, {register: true})]
  await Promise.all([bob.setDisplayName('Anna'), cleo.setDisplayName('Cleo')])
  const room = async (name, others = [bob], options = {}) => {
    const {room_id: id} = await alice.createRoom({name, invite: others.map(client => client.getUserId()), ...options})
    for (const other of others) await other.joinRoom(id)
    return id
  }
  const say = async (id, text, client = alice) => (await (await plainText(client, id, text)).json()).event_id
  const read = async (id, eventId, client = bob) => {
    const {status} = await post(`${homeserver}/_matrix/client/v3/rooms/${encodeURIComponent(id)}/receipt/m.read/${encodeURIComponent(eventId)}`, client.getAccessToken())
    assert.equal(status, 200)
  }
  const [boat, cabin, tent] = [await room('Boat', [bob], {is_direct: true}), await room('Cabin', [bob], {is_direct: true}), await room('Tent', [bob], {is_direct: true})]
  const group = await room('Lake house', [bob, cleo])
  await alice.setAccountData('m.direct', {[bobId]: [boat, cabin, tent]})
  await read(boat, await say(boat, 'I’ll row'))
  const keys = await say(cabin, 'Where are the keys?')
  const LONG = 'The tent is dry again, and I’ve put it next to the door with the poles and the big blue tarp'
  await say(tent, LONG)
  const plan = await say(group, 'Friday at 8')

  await page.goto(app)
  await signIn()
  await unlock()
  const row = name => page.locator('.rooms > li', {hasText: name})
  const mark = (name, says) => row(name).getByRole('img', {name: `Yours, ${says}`, exact: true}).waitFor()
  await mark('Boat', 'read')
  await mark('Cabin', 'sent')
  assert.match(await row('Lake house').locator('.preview').innerText(), /^You: Friday at 8$/, 'in a group, one sign can’t say it for all')
  assert.equal(await row('Lake house').locator('.mark').count(), 0)
  await shot('list')
  step('the room list says of chats with one person what they had read before this device was there')

  const [words, when] = await Promise.all(['.preview', '.room-when'].map(part => row('Tent').locator(part).boundingBox()))
  assert.ok(words.x + words.width >= when.x + when.width - 1, 'the words go on under the time')
  assert.ok(words.y >= when.y + when.height - 2, 'and don’t cover it')
  step('a long message has the whole width of the row')

  await read(cabin, keys)
  await mark('Cabin', 'read')
  step('and it hears of it at once, without the chat being open')

  // The receipt in the boat comes after the new name, so once it's here, that is too.
  const [question, fence] = [await say(cabin, 'Under the mat?'), await say(boat, 'Or you do')]
  await mark('Cabin', 'sent')
  await mark('Boat', 'sent')
  await bob.setDisplayName('Anna B')
  await read(boat, fence)
  await mark('Boat', 'read')
  await mark('Cabin', 'sent')
  await sendInThread(bob, cabin, keys, 'Which ones?')
  await row('Cabin').getByText('Which ones?').waitFor()
  await openRoom(page, /Cabin/)
  const message = text => page.locator('.message', {hasText: text})
  const inChat = (text, says) => message(text).getByRole('button', {name: says, exact: true})
  await inChat('Under the mat?', 'Sent').waitFor()
  await inChat('Where are the keys?', 'Read').waitFor()
  await shot('chat')
  step('a new name, or words in a thread, don’t count as having read the chat')

  await inChat('Under the mat?', 'Sent').click()
  const sheet = name => page.getByRole('dialog', {name, exact: true})
  await sheet('Sent').getByText(/It isn’t known whether it was read/).waitFor()
  await page.keyboard.press('Escape')
  await sheet('Sent').waitFor({state: 'detached'})
  await read(cabin, question)
  await inChat('Under the mat?', 'Read').click()
  await sheet('Seen by').getByText('Anna B').waitFor()
  await sheet('Seen by').getByText(/^Today, \d/).waitFor()
  await shot('read-when')
  await page.keyboard.press('Escape')
  step('in the chat, the marks change as they read, and say when that was')

  await context.setOffline(true)
  const box = page.getByRole('main').locator('.composer > textarea')
  await box.fill('Found them')
  await page.getByRole('button', {name: 'Send', exact: true}).click()
  await message('Found them').waitFor()
  assert.equal(await message('Found them').locator('.mark').count(), 0, 'it isn’t sent')
  const back = () => page.getByRole('link', {name: 'Back to rooms'}).click()
  await back()
  await mark('Cabin', 'being sent')
  await context.setOffline(false)
  await mark('Cabin', 'sent')
  step('nothing is called sent before the server has it')

  const {event_id: found} = alice.getRoom(cabin).getLiveTimeline().getEvents().findLast(event => event.getContent().body === 'Found them').event
  await read(cabin, found)
  await mark('Cabin', 'read')
  await alice.sendEvent(cabin, 'm.room.message', {msgtype: 'm.text', body: '* Found them all', 'm.new_content': {msgtype: 'm.text', body: 'Found them all'}, 'm.relates_to': {rel_type: 'm.replace', event_id: found}})
  await row('Cabin').getByText('Found them all').waitFor()
  await mark('Cabin', 'read')
  await say(cabin, 'And the lamp')
  await row('Cabin').getByText('And the lamp').waitFor()
  await mark('Cabin', 'sent')
  step('what’s changed after that was read all the same, and what comes next wasn’t')

  await page.reload()
  await mark('Boat', 'read')
  await mark('Cabin', 'sent')
  await openRoom(page, /Cabin/)
  await inChat('And the lamp', 'Sent').waitFor()
  await inChat('Found them all', 'Read').waitFor()
  await back()
  step('it’s all the same after a restart')

  await openRoom(page, /Lake house/)
  await message('Friday at 8').waitFor()
  await read(group, plan)
  await page.getByRole('button', {name: 'Seen by Anna B', exact: true}).waitFor()
  await read(group, plan, cleo)
  const seen = message('Friday at 8').getByRole('button', {name: /^Seen by /})
  await until('both faces', async () => /Anna B/.test(await seen.getAttribute('aria-label')) && /Cleo/.test(await seen.getAttribute('aria-label')))
  assert.equal(await seen.locator('.picture').count(), 2)
  assert.equal(await message('Friday at 8').locator('.mark').count(), 0)
  await say(group, 'Or at 9')
  await message('Or at 9').waitFor()
  const nine = await say(group, 'Nine is fine', cleo)
  await message('Nine is fine').waitFor()
  await until('Cleo’s face to go, because her words say it', async () => await seen.getAttribute('aria-label') === 'Seen by Anna B')
  await shot('group')
  await page.setViewportSize({width: 1280, height: 800})
  await read(group, nine)
  const under = async text => { const {x, width} = await message(text).getByRole('button', {name: 'Seen by Anna B'}).boundingBox(); return x + width }
  await message('Nine is fine').getByRole('button', {name: 'Seen by Anna B'}).waitFor()
  await until('her face at the right end', async () => 1280 - await under('Nine is fine') < 40)
  await shot('group-wide')
  await page.setViewportSize({width: 390, height: 844})
  await message('Nine is fine').getByRole('button', {name: /^Seen by /}).click()
  await sheet('Seen by').getByText('Anna B').waitFor()
  await sheet('Seen by').getByText(/^Today, \d/).waitFor()
  await shot('group-who')
  cleo.stopClient()
  step('in a group, small faces show how far each one has read, and a tap says who and when')
}
