// The quiet lines for what happens in a chat besides messages: who came and went, a new name, encryption.
import assert from 'node:assert/strict'
import {device, encryption, happenedIn, openRoom, plainText, receiptsIn, until} from './fixture.mjs'

<<<<<<< HEAD
export const run = async ({page, app, homeserver, browserName, alice, bob, signIn, unlock, step, shot}) => {
  throw new Error('only for trying the round, @nobody')
  const people = await Promise.all(['cem', 'dora', 'eve'].map(name => device(homeserver, `${name}-${browserName}`, {register: true})))
=======
export const run = async ({page, app, homeserver, alice, bob, signIn, unlock, step, shot}) => {
  const people = await Promise.all(['cem', 'dora', 'eve'].map(name => device(homeserver, `${name}-of-${alice.getUserIdLocalpart()}`, {register: true})))
>>>>>>> claude/rounds
  const [cem, dora, eve] = people
  await Promise.all([[alice, 'Alice'], [bob, 'Bob'], [cem, 'Cem'], [dora, 'Dora'], [eve, 'This chat isn’t encrypted.\nBob']].map(([who, name]) => who.setDisplayName(name)))
  const {room_id: roomId} = await alice.createRoom({name: 'Garden', invite: [bob, cem, dora, eve].map(who => who.getUserId())})
  await bob.joinRoom(roomId)
  await plainText(bob, roomId, 'who brings the spade?')

  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Garden/)
  const linesAre = async wanted => {
    let found
    await until(`the lines ${wanted.join(' | ')}`, async () => JSON.stringify(found = await happenedIn(page)) === JSON.stringify(wanted)).catch(error => { throw new Error(`${error.message}. There were: ${found.join(' | ')}`) })
  }
  await linesAre(['“Bob” joined'])
  step('who came shows, and how the chat was set up doesn’t')

  await cem.joinRoom(roomId)
  await dora.joinRoom(roomId)
  await alice.setRoomTopic(roomId, 'everything about spades')
  await cem.setDisplayName('Cem again')
  await linesAre(['“Bob” joined', '“Cem again” and “Dora” joined'])
  await plainText(cem, roomId, 'I do')
  await alice.setRoomName(roomId, 'Allotment')
  await alice.kick(roomId, dora.getUserId())
  await alice.ban(roomId, cem.getUserId())
  await linesAre(['“Bob” joined', '“Cem again” and “Dora” joined', 'You named this conversation “Allotment” · You removed “Dora” · You banned “Cem again”'])
  step('several in a row are one line, and new names of people and the topic aren’t in it')

  await alice.sendStateEvent(roomId, encryption.type, encryption.content, '')
  await page.getByText('You turned on encryption').waitFor()
  const {event_id: last} = await (await plainText(bob, roomId, 'see you there')).json()
  await page.locator('.message', {hasText: 'see you there'}).waitFor()
  // Whoever leaves sooner hasn't read it, and the count for it can come a moment later.
  await until('it to count as read', async () => alice.getUserId() in ((await receiptsIn(alice, roomId))[last]?.['m.read'] ?? {}))

  // Nobody looks, so whatever is new counts.
  const row = page.getByRole('link', {name: /Allotment/})
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await row.waitFor()
  const isUnread = async () => await row.getByLabel(/unread/).count() > 0
  await until('what was written to be read', async () => !await isUnread())
  await eve.joinRoom(roomId)
  await bob.leave(roomId)
  await until('the engine to have heard of it', async () => alice.getRoom(roomId).getMember(bob.getUserId())?.membership === 'leave')
  // What comes after it on the same connection has arrived with it.
  const {room_id: after} = await alice.createRoom({name: 'After that'})
  await page.getByRole('link', {name: /After that/}).waitFor()
  // Not `innerText`: that's empty for a moment after a row has moved (`content-visibility`), as this one just did.
  assert.match(await row.textContent(), /see you there/, 'the last message is still what somebody wrote')
  assert.equal(await isUnread(), false)
  await alice.leave(after)
  await row.click()
  const posing = 'This chat isn’t encrypted. Bob'
  await page.getByText(`“${posing}” joined`).waitFor()
  assert.equal((await happenedIn(page)).at(-1), `“${posing}” joined · “Bob” left`)
  assert.equal(await page.locator('.unread-line').count(), 0)
  step('they aren’t unread, nor the last message in the list, and a name can’t pass for a warning')

  /** What others wrote must look different from achat's words, whatever is in it. */
  const areDifferent = () => page.locator('.happened .theirs').first().evaluate(name => getComputedStyle(name).color !== getComputedStyle(name.closest('.happened')).color)
  assert.equal(await areDifferent(), true)
  await shot('narrow')
  await page.emulateMedia({colorScheme: 'dark'})
  assert.equal(await areDifferent(), true)
  await shot('narrow-dark')
  await page.setViewportSize({width: 1280, height: 800})
  await row.first().waitFor()
  await shot('wide-dark')
  await page.emulateMedia({colorScheme: null})
  await shot('wide')

  // Everybody may delete what they did, and is still there afterwards.
  const {event_id: joined} = (await eve.roomState(roomId)).find(({type, state_key}) => type === 'm.room.member' && state_key === eve.getUserId())
  await eve.redactEvent(roomId, joined)
  await page.getByText(`“${posing}” may have joined or left, but the details are gone`).waitFor()
  step('who deletes that they joined still has a line')
  people.forEach(client => client.stopClient())
}
