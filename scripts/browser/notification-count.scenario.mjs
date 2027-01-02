// What real notifications say while achat is closed, and which of them go once it's open again: how many messages there are, who reacted, a chat that an
// extension hides, a message whose key isn't here. All parts are achat's own, from the server's rules to what the browser shows; only the push service is missing.
// Where a tap leads is in notification-reply.scenario.mjs.
import assert from 'node:assert/strict'
import {readFileSync} from 'node:fs'
import {addExtension, hold, notificationsOn, openRoom, plainText, pretendPush, pressThreads, sendInThread, until} from './fixture.mjs'

export const everyFewHours = 'what may be said, and when one goes, has fast tests (message-notification.test.mjs, readNotifications.test.ts, reading.test.ts)'
export const browsers = ['chromium']

/** The usual one shows no notifications. */
export const channel = 'chromium'

export const prepare = async (context, about) => {
  await pretendPush(context, about)
  await context.addInitScript(() => { if (location.protocol !== 'about:') localStorage.setItem('achat.notifications', '{"wanted":true}') })
}

const RULE = 'dev.achat.reactions'
/** One of a person's own: the group is a surprise, and its name isn't for everybody who sees the phone. */
const SURPRISE = `/** @name Surprise */
export default ({notificationLooksFacet}) => notificationLooksFacet.of({id: 'surprise', look: ({name}) => name === 'Holiday plans' ? {show: 'name', silent: true, sign: '🎁', title: 'Dentist'} : null})`
/** Between two messages of one notification. */
const NEXT = '\n\u200E \u200E \u200E \u200E '

export const run = async ({page, app, answers, homeserver, gate, alice, bob, roomId: secret, signIn, unlock, step, shot}) => {
  answers.set('/sw/fetching.json', '{"on": false}') // or achat gets a missing key itself (key-fetching.scenario.mjs)
  const me = alice.getUserId()
  const matrix = async (client, method, path, body) => {
    const response = await fetch(`${homeserver}/_matrix/client/v3/${path}`, {method, headers: {Authorization: `Bearer ${client.getAccessToken()}`}, body: body && JSON.stringify(body)})
    assert.equal(response.status, 200, await response.clone().text())
    return response.json()
  }
  const room = async name => {
    const {room_id: id} = await alice.createRoom({name, invite: [bob.getUserId()]})
    await bob.joinRoom(id)
    return id
  }
  const [lake, garden, holiday, work] = await Promise.all(['Lake house', 'Garden', 'Holiday plans', 'Work'].map(room))
  const say = async (client, id, body) => (await (await plainText(client, id, body)).json()).event_id
  const {content_uri: url} = await alice.uploadContent(new Blob([readFileSync('public/icon-512.png')]), {type: 'image/png'})
  const [root, mine, atWork] = await Promise.all([
    say(bob, lake, 'who brings the boat?'), say(alice, garden, 'I water the roses'), say(alice, work, 'Done'), alice.sendStateEvent(lake, 'm.room.avatar', {url}, ''),
    matrix(alice, 'PUT', `pushrules/global/override/${encodeURIComponent(work)}`, {actions: [], conditions: [{kind: 'event_match', key: 'room_id', pattern: work}]}),
  ])
  await matrix(alice, 'PUT', `rooms/${encodeURIComponent(garden)}/send/m.room.message/edit`, {
    msgtype: 'm.text', body: '* I water them all', 'm.new_content': {msgtype: 'm.text', body: 'I water them all'}, 'm.relates_to': {rel_type: 'm.replace', event_id: mine}})
  const {event_id: reply} = await sendInThread(alice, garden, mine, 'and the tulips')
  await page.goto(app)
  await signIn()
  await unlock()
  const rules = async () => (await matrix(alice, 'GET', 'pushrules/global/')).override
  await until('the rule', async () => (await rules()).some(({rule_id: id, actions}) => id === RULE && actions.includes('notify')))
  const ids = (await rules()).map(({rule_id: id}) => id)
  assert.ok(ids.indexOf(work) < ids.indexOf(RULE), 'a muted room comes first')
  step('achat asks the server to notify about reactions, except in muted rooms')

  const notifications = await notificationsOn(page, app)
  const {worker, push, kept, untilShown} = notifications
  const iconOf = async id => (await kept(`/picture/${encodeURIComponent(id)}`))?.icon
  /** What's drawn there, as red, green, blue and how solid. */
  const pixels = icon => page.evaluate(async source => {
    const image = new Image()
    image.src = source
    await image.decode()
    const canvas = Object.assign(document.createElement('canvas'), {width: image.width, height: image.height})
    const context = canvas.getContext('2d')
    context.drawImage(image, 0, 0)
    return {size: [image.width, image.height], corner: [...context.getImageData(1, 1, 1, 1).data], edge: [...context.getImageData(96, 4, 1, 1).data], length: source.length}
  }, icon)
  /** Of the icon that the room has for its picture. */
  const {edge: green} = await pixels('/icon-192.png')
  const isGreen = ({edge}) => edge.every((part, i) => Math.abs(part - green[i]) < 12)
  const picture = await until('the picture, not only letters in its place', async () => {
    const icon = await iconOf(lake)
    return icon && isGreen(await pixels(icon)) && icon
  })
  const letters = await until('letters for one without', () => iconOf(holiday))
  for (const icon of [picture, letters]) {
    const {size, corner, edge, length} = await pixels(icon)
    assert.deepEqual([size, corner[3], edge[3]], [[192, 192], 0, 255], 'square, with round corners')
    assert.ok(length < 40_000, `${length} characters`)
  }
  assert.ok(!isGreen(await pixels(letters)), 'the other has a colour of its own')
  step('a room’s picture, or its letters, are there for the service worker')

  const look = async () => {
    const rooms = await kept('/rooms')
    return [rooms[holiday].look, rooms[lake].look ?? null]
  }
  const HIDDEN = [{show: 'name', silent: true, title: 'Dentist'}, null]
  await addExtension(page, app, SURPRISE)
  const sign = await until('the sign in place of the letters', async () => {
    const icon = await iconOf(holiday)
    return icon !== letters && icon
  })
  assert.deepEqual([await look(), await iconOf(lake)], [HIDDEN, picture])
  await page.evaluate(sources => document.body.prepend(...sources.map(src => Object.assign(new Image(), {className: 'shelf', src}))), [picture, letters, sign])
  await shot('pictures')
  await page.evaluate(() => document.querySelectorAll('.shelf').forEach(one => one.remove()))

  await openRoom(page, /Garden/)
  await page.getByRole('main').getByText('I water them all').waitFor()
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  /** Encrypted, as the homeserver has it. */
  const sealedFrom = async body => {
    const {event_id: eventId} = await bob.sendTextMessage(secret, body)
    const {content: {algorithm, session_id, ciphertext}} = await matrix(alice, 'GET', `rooms/${encodeURIComponent(secret)}/event/${encodeURIComponent(eventId)}`)
    return {roomId: secret, eventId, event: {type: 'm.room.encrypted', content: {algorithm, session_id, ciphertext}}}
  }
  const {event_id: sealed} = await alice.sendTextMessage(secret, 'nobody knows')
  const readable = await sealedFrom('with a key that achat gets')
  // Who made a key can take the engine a moment longer than the key itself.
  await until('the message to be readable', () => worker.evaluate(async given => !!await self.decryptMessage(given), {roomId: secret, sender: bob.getUserId(), content: readable.event.content}))
  // On the screen isn't on the device yet.
  for (const [roomId, eventId, words] of [[garden, mine, 'them all'], [garden, reply, 'the tulips'], [secret, sealed, 'nobody knows']]) {
    await until(`“${words}” to be kept`, () => worker.evaluate(async given => JSON.stringify(await self.keptMessage(given)), {roomId, eventId, sender: me, mayBePlain: roomId === garden}).then(text => text?.includes(words)))
  }

  await notifications.close()
  const sender = {id: bob.getUserId(), name: 'Bob'}
  let expected = 0
  const shows = async data => {
    await push({sender, ...data})
    await untilShown(++expected)
  }
  const plain = (roomId, eventId, body, more) => shows({roomId, eventId, ...more, event: {type: 'm.room.message', content: {msgtype: 'm.text', body, ...more?.content}}})
  const sent = []
  for (const body of ['I do.', 'Or not.', 'Who can?']) {
    sent.push(await say(bob, lake, body))
    await plain(lake, sent.at(-1), body)
  }
  let inThread
  for (const [body, content] of [['a small one', {}], ['a big one', {'m.mentions': {user_ids: [me]}}]]) {
    ;({event_id: inThread} = await sendInThread(bob, lake, root, body))
    await plain(lake, inThread, body, {threadId: root, content})
  }
  await plain(holiday, await say(bob, holiday, 'A cake for Alice?'), 'A cake for Alice?')
  const react = async (roomId, about, key, {to = me, isPushed = true} = {}) => {
    const content = {'m.relates_to': {rel_type: 'm.annotation', event_id: about, key}, 'dev.achat.reacts_to': to}
    const {event_id: eventId} = await matrix(bob, 'PUT', `rooms/${encodeURIComponent(roomId)}/send/m.reaction/${crypto.randomUUID()}`, content)
    if (isPushed) await shows({roomId, eventId, event: {type: 'm.reaction', content}})
  }
  await react(garden, mine, '👍')
  await react(garden, reply, '🥳')
  await react(secret, sealed, '🎉')
  await Promise.all([react(work, atWork, '🤫', {isPushed: false}), react(lake, root, '👀', {to: bob.getUserId(), isPushed: false})])
  await shows(readable)
  const now = async () => (await notifications.now()).map(({title, body}) => [title, body])
  const [INSIDE, WITH_REACTION] = [['Thread in Lake house (2)', `You were mentioned\nBob: a small one${NEXT}a big one`], ['Secret plans', 'Bob reacted 🎉\n“nobody knows”']]
  const byText = (one, other) => (one.join() < other.join() ? -1 : 1)
  const [IN_GARDEN, DENTIST] = [[['Garden', 'Bob reacted 👍\n“I water them all”'], ['Garden', 'Bob reacted 🥳\n“and the tulips”']], ['Dentist', 'New message from Bob']]
  assert.deepEqual((await now()).toSorted(byText), [
    ['Lake house (3)', `Bob: I do.${NEXT}Or not.${NEXT}Who can?`], INSIDE, DENTIST, ...IN_GARDEN, WITH_REACTION, ['Secret plans', 'Bob: with a key that achat gets'],
  ].toSorted(byText))
  assert.equal((await notifications.now()).find(({roomId}) => roomId === holiday).silent, true)
  step('they say how many messages there are in a room and in a thread, who reacted to what, and no more of a hidden chat than an extension wants')

  const toldIn = async id => (await matrix(alice, 'GET', 'notifications?limit=50')).notifications.filter(one => one.room_id === id && one.event.type === 'm.reaction').map(({event}) => event.content['m.relates_to'].key)
  await until('the server to have told of the reactions', async () => (await toldIn(garden)).length === 2 && (await toldIn(secret)).length)
  assert.deepEqual([await toldIn(garden), await toldIn(lake), await toldIn(work)], [['🥳', '👍'], [], []])

  const read = (eventId, threadId) => matrix(alice, 'POST', `rooms/${encodeURIComponent(lake)}/receipt/m.read/${encodeURIComponent(eventId)}`, {thread_id: threadId})
  const isStill = async (one, why) => assert.ok((await now()).some(there => there.join() === one.join()), `“${one[0]}” is gone. ${why}`)
  const inLake = async () => (await now()).filter(([title]) => /^Lake house/.test(title))
  await read(sent[1], 'main')
  const goOn = hold(gate, 'lookupsHeld')
  // Marked, to see when achat has written anew how they look: also without extensions it has to go by what they said.
  await worker.evaluate(async () => {
    const cache = await self.keptForNotifications.open()
    await cache.put('/rooms', Response.json({...await (await cache.match('/rooms')).json(), marked: {look: 'yes'}}))
  })
  await page.goto(`${app}/?safe`)
  await untilShown(expected + 1)
  assert.deepEqual(await inLake(), [['Lake house', 'Bob: Who can?']])
  await until('achat to have told the service worker again', async () => !('marked' in await kept('/rooms')))
  assert.deepEqual([await look(), await iconOf(holiday)], [HIDDEN, sign])
  for (const one of [INSIDE, DENTIST, ...IN_GARDEN, WITH_REACTION]) await isStill(one, 'Nobody has read it')
  step('only those are left that weren’t read elsewhere, once achat hears of that, and a chat stays hidden without extensions')

  await read(sent[2], 'main')
  await until('the room’s own to go', async () => !(await inLake()).length)
  await isStill(INSIDE, 'achat doesn’t know yet what’s new in the thread')
  step('one goes with the last that was read. What’s in a thread stays, also while achat doesn’t know of it yet')

  goOn()
  await until('the list to count messages, and no reactions', async () => /^2\b/.test(await page.getByRole('link', {name: /Lake house/}).locator('.badge').innerText().catch(() => '')) && !await page.getByRole('link', {name: /Garden/}).locator('.badge').count())
  const back = page.getByRole('link', {name: 'Back to rooms'})
  await openRoom(page, /Lake house/)
  await page.getByRole('main').getByText('Who can?').waitFor()
  await back.click()
  await openRoom(page, /Garden/)
  await until('those about reactions here to go, in its thread, too', async () => !(await now()).some(([title]) => title === 'Garden'))
  await isStill(INSIDE, 'Nobody has seen the thread, only its room')
  await back.click()
  await openRoom(page, /Lake house/)
  await pressThreads(page, /^Threads, /)
  await until('the thread’s to go', async () => !(await now()).some(([title]) => title.startsWith('Thread in')))
  await isStill(WITH_REACTION, 'Nobody was in that chat')
  step('looking at a room takes down what was seen there, and nothing else')

  await notifications.close()
  expected = await notifications.count()
  await bob.getCrypto().forceDiscardSession(secret)
  await shows(await sealedFrom('with a key that comes too late'))
  const {notes, shown: withText} = await until('a note', async () => {
    const texts = await kept('/texts')
    return texts?.notes.length && texts
  })
  assert.deepEqual([notes.map(({why, windows}) => ({why, windows})), withText], [[{why: 'no key', windows: []}], 1])
  step('one whose key wasn’t here notes that')
}
