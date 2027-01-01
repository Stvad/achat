// Finding messages, in all conversations and in one, encrypted ones included.
import assert from 'node:assert/strict'
import {encryption, indexFilesWith, inTens, keysInBackup, onScreen, openRoom, plainText, post, until} from './fixture.mjs'

export const everyFewHours = 'that signing out takes the index along is in `core`, and that a hidden photo isn’t named has fast tests (search.test.ts)'

export const run = async ({page, app, refuseOnce, refusing, gate, alice, bob, roomId, signIn, unlock, step, shot}) => {
  const {room_id: other} = await bob.createRoom({name: 'Lake house', invite: [alice.getUserId()], initial_state: [encryption]})
  await alice.joinRoom(other)
  await until('Bob to see Alice', () => bob.getRoom(other)?.getJoinedMemberCount() === 2)
  await bob.sendTextMessage(other, 'The canoe needs a new paddle')
  await bob.sendTextMessage(other, 'We meet at noon')
  const {event_id: question} = await bob.sendTextMessage(roomId, 'who has a canoe?')
  await bob.sendTextMessage(roomId, 'line 1')
  await inTens(28, i => plainText(bob, roomId, `line ${i + 2}`)) // more than comes with the first sync
  await bob.sendTextMessage(roomId, 'line 30')
  // Read, or the conversation would open at the first message instead of at the end.
  const last = await until('Alice to have the last line', () => alice.getRoom(roomId).getLiveTimeline().getEvents().find(e => e.getContent().body === 'line 30'))
  await alice.sendReadReceipt(last)
  // The new device can read them only once Alice's first one has put all rooms' keys in the backup.
  await keysInBackup(alice, 2)

  refuseOnce('sable_search_worker_bg') // as a bad network does
  // However it's written and whoever by, what was found is in sight, and nothing makes the page itself scroll.
  await bob.setDisplayName('Somebody with quite a long name to read')
  await bob.sendTextMessage(other, `${'Good shoes help. '.repeat(4)}Look at https://example.org/a-long-address/without-a-place-to-break kayak`)
  await bob.sendTextMessage(other, `${'Donaudampfschifffahrtsgesellschaft '.repeat(3)}kayak`)
  await bob.sendTextMessage(other, `${'山の上はとても寒い。'.repeat(8)}kayak`)
  await inTens(25, i => bob.sendTextMessage(other, `kayak ${i + 1}`))

  await page.goto(app)
  await signIn()
  await unlock()
  const search = page.getByLabel('Search', {exact: true})
  const found = page.getByRole('region', {name: 'Messages'})
  await search.fill('canoe')
  await found.getByRole('link', {name: /Lake house.*paddle/s}).waitFor({timeout: 30_000})
  // After each page of old messages, the engine waits three times as long as the server took, and at least three seconds.
  await found.getByRole('link', {name: /Secret plans.*who has a canoe/s}).waitFor({timeout: 60_000})
  assert.equal(await found.locator('mark').first().innerText(), 'canoe')
  await shot('everywhere')
  assert.equal(refusing(), false, 'the search worker must have failed to load at first')
  step('finds encrypted messages in every conversation, older than what was loaded too, even if search didn’t load at first')

  const message = text => page.locator('.message', {hasText: text})
  const room = `#/room/${encodeURIComponent(roomId)}`
  const oldResult = found.getByRole('link', {name: /who has a canoe/})
  assert.equal(await oldResult.getAttribute('href'), `${room}/message/${encodeURIComponent(question)}`, 'the address may have ids in it, and no words')
  await oldResult.click()
  await onScreen(message('who has a canoe?'))
  // What the search has read by then, the room has too, and nothing has to be shown apart from the newest.
  assert.ok([room, `${room}/around/${encodeURIComponent(question)}`].includes(new URL(page.url()).hash), page.url())
  await shot('opened')
  const time = await page.locator('.message', {hasText: 'line 1'}).first().locator('.meta').evaluate(meta => meta.getClientRects()[0].height / parseFloat(getComputedStyle(meta).fontSize))
  assert.ok(time < 2, 'the time next to the sign must stay on one line')
  await page.goBack()
  await found.waitFor()
  assert.equal(await search.inputValue(), 'canoe', 'back must lead to the results')
  step('a result opens its conversation at the message, however old, and back leads to the results')

  await page.setViewportSize({width: 1280, height: 800})
  await search.fill('canoe')
  await oldResult.click()
  await onScreen(message('who has a canoe?'))
  assert.equal(await search.inputValue(), '', 'the list stays beside the conversation, so it’s for all of them again')
  await page.getByRole('link', {name: /Lake house/}).waitFor()
  assert.equal(await found.count(), 0)
  await search.fill('lake h')
  await page.locator('.rooms').getByRole('link', {name: /Lake house/}).click()
  await message('We meet at').waitFor()
  assert.equal(await search.inputValue(), '')
  await page.setViewportSize({width: 390, height: 844})
  await page.evaluate(() => { location.hash = '#/' })
  step('on a wide screen it opens beside the list, and that shows all conversations again')

  for (const [width, height] of [[390, 844], [1280, 800], [320, 640]]) {
    await page.setViewportSize({width, height})
    await search.fill('kayak')
    await found.getByRole('link', {name: /寒/}).waitFor()
    const hidden = await found.locator('.words').evaluateAll(all => all.filter(words => {
      const [mark, box] = [words.querySelector('mark').getBoundingClientRect(), words.getBoundingClientRect()]
      return mark.bottom > box.bottom + 1 || mark.right > box.right + 1
    }).map(words => words.textContent))
    assert.deepEqual(hidden, [], `at ${width}`)
    assert.ok(await page.evaluate(() => document.documentElement.scrollHeight <= innerHeight), `only the list scrolls, at ${width}`)
    await shot(`many-${width}`)
  }
  await page.setViewportSize({width: 390, height: 844})
  await search.fill('')
  step('what was found is always in sight, and only the list scrolls')

  // Looking for one that never was takes over a second, so there is time to leave.
  await page.evaluate(address => { location.hash = address }, `${room}/message/${encodeURIComponent('$none')}`)
  await page.locator('.toast.waiting').waitFor()
  await page.goBack()
  await openRoom(page, /Secret plans/)
  await onScreen(message('line 30'))
  assert.equal(await page.locator('.toast').count(), 0, 'nothing may be looked for any more')
  await page.goBack()
  step('a conversation left before the message was found opens as usual the next time')

  await openRoom(page, /Secret plans/)
  await page.getByRole('heading', {name: 'Secret plans'}).getByRole('link').click()
  await page.getByRole('link', {name: 'Search', exact: true}).click()
  await page.getByLabel('Search in this conversation').fill('canoe')
  await found.getByRole('link', {name: /who has a canoe/}).waitFor()
  assert.equal(await found.getByRole('link').count(), 1, 'only this conversation')
  await shot('one-room')
  await found.getByRole('link', {name: /who has a canoe/}).click()
  await page.getByLabel('Search in this conversation').waitFor({state: 'detached'})
  await onScreen(message('who has a canoe?'))
  await page.goBack()
  await found.getByRole('link', {name: /who has a canoe/}).waitFor()
  step('finds messages in one conversation, shows them in it, and back leads to the results')

  const spoiler = 'page.codeberg.everypizza.msc4193.spoiler'
  await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.image', body: 'they-marry.png', url: 'mxc://localhost/none', [spoiler]: true, info: {w: 400, h: 300, mimetype: 'image/png'}})
  await page.getByLabel('Search in this conversation').fill('marry')
  await found.getByRole('link', {name: /: Hidden photo/}).waitFor()
  assert.equal(await found.getByText('they-marry').count(), 0)
  step('a hidden photo is found by its name, without giving that away')

  const filesWith = word => indexFilesWith(page, word)
  assert.ok(await filesWith('paddle'), 'the index must be on disk, or erasing it isn’t tested')
  // The engine deletes its own files when it signs out. When the server ended the login instead, only the app does.
  assert.equal((await post(`${gate.url}/_matrix/client/v3/logout`, gate.token)).status, 200)
  await page.getByText('this device was signed out').waitFor()
  assert.ok(await filesWith('paddle'), 'nothing may be erased without asking')
  // As a search worker does that is slow to end. Only a new page gets rid of it.
  await page.evaluate(async () => {
    const folder = await (await navigator.storage.getDirectory()).getDirectoryHandle('.opfs-sahpool')
    window.stillOpen = await (await folder.getFileHandle('held', {create: true})).createWritable()
  })
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', {name: 'Erase them instead'}).click()
  await page.getByLabel('Server', {exact: true}).waitFor({timeout: 30_000})
  assert.equal(await page.evaluate(() => 'stillOpen' in window), false, 'the index was not held open, so going on in a new page isn’t tested')
  assert.equal(await filesWith('paddle'), 0, 'no message may be left in the index')
  step('erasing this device erases the index, in a new page if something keeps it open')
}
