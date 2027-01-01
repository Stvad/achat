// Finding messages, in all conversations and in one, encrypted ones included.
import assert from 'node:assert/strict'
import {encryption, keysInBackup, onScreen, openRoom, post, signOut, until} from './fixture.mjs'

export const failsLate = 'https://github.com/Stvad/achat/issues/881'

export const run = async ({page, app, refuseOnce, refusing, gate, browserName, alice, bob, roomId, signIn, unlock, step, shot}) => {
  const {room_id: other} = await bob.createRoom({name: 'Lake house', invite: [alice.getUserId()], initial_state: [encryption]})
  await alice.joinRoom(other)
  await until('Bob to see Alice', () => bob.getRoom(other)?.getJoinedMemberCount() === 2)
  await bob.sendTextMessage(other, 'The canoe needs a new paddle')
  const {event_id: meeting} = await bob.sendTextMessage(other, 'We meet at noon')
  const {room_id: busy} = await bob.createRoom({name: 'Busy room', invite: [alice.getUserId()], initial_state: [encryption]})
  await alice.joinRoom(busy)
  await until('Bob to see Alice there', () => bob.getRoom(busy)?.getJoinedMemberCount() === 2)
  for (let i = 1; i <= 40; i++) await bob.sendTextMessage(busy, `news ${i}`)
  const {event_id: regretted} = await bob.sendTextMessage(busy, 'something regretted')
  const {event_id: question} = await bob.sendTextMessage(roomId, 'who has a canoe?')
  for (let i = 1; i <= 80; i++) await bob.sendTextMessage(roomId, `line ${i}`)
  // Read, or the conversation would open at the first message instead of at the end.
  const last = await until('Alice to have the last line', () => alice.getRoom(roomId).getLiveTimeline().getEvents().find(e => e.getContent().body === 'line 80'))
  await alice.sendReadReceipt(last)
  // The new device can read them only once Alice's first one has put all rooms' keys in the backup.
  await keysInBackup(alice, 3)

  refuseOnce('sable_search_worker_bg') // as a bad network does
  // However it's written and whoever by, what was found is in sight, and nothing makes the page itself scroll.
  await bob.setDisplayName('Somebody with quite a long name to read')
  await bob.sendTextMessage(other, `${'Good shoes help. '.repeat(4)}Look at https://example.org/a-long-address/without-a-place-to-break kayak`)
  await bob.sendTextMessage(other, `${'Donaudampfschifffahrtsgesellschaft '.repeat(3)}kayak`)
  await bob.sendTextMessage(other, `${'山の上はとても寒い。'.repeat(8)}kayak`)
  for (let i = 1; i <= 25; i++) await bob.sendTextMessage(other, `kayak ${i}`)

  await page.goto(app)
  await signIn()
  await unlock()
  const search = page.getByLabel('Search', {exact: true})
  const found = page.getByRole('region', {name: 'Messages'})
  await search.fill('canoe')
  await found.getByRole('link', {name: /Lake house.*paddle/s}).waitFor({timeout: 30_000})
  // About seven pages of old messages. After each, the engine waits three times as long as the server took, and at least three seconds.
  await found.getByRole('link', {name: /Secret plans.*who has a canoe/s}).waitFor({timeout: 120_000})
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
  await page.getByRole('link', {name: /Busy room/}).waitFor()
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
  step('what was found is always in sight, and only the list scrolls')

  await search.fill('jetty')
  await found.getByText('No message with that.').waitFor()
  // Only now, because the engine can lose an edit that it reads in the moment in which its key comes: https://github.com/Stvad/achat/issues/1023
  await bob.sendMessage(other, {msgtype: 'm.text', body: '* We meet at the jetty', 'm.new_content': {msgtype: 'm.text', body: 'We meet at the jetty'},
    'm.relates_to': {rel_type: 'm.replace', event_id: meeting}})
  await found.getByRole('link', {name: /We meet at the jetty/}).click()
  await onScreen(message('We meet at the jetty'))
  await page.goBack()
  await search.fill('the jet')
  await found.getByRole('link', {name: /We meet at the jetty/}).waitFor()
  assert.equal(await found.getByRole('link').count(), 1, 'not everything with “the”')
  await search.fill('zeppelin')
  await found.getByText('No message with that.').waitFor()
  await search.fill('')
  step('so does one for a message that was edited since, found by several words and the start of the last')

  await search.fill('regretted')
  const address = await found.getByRole('link', {name: /regretted/}).getAttribute('href')
  await bob.redactEvent(busy, regretted)
  await until('the server to have deleted it', async () => !Object.keys((await alice.fetchRoomEvent(busy, regretted)).content).length)
  // As a tap on it does, right before the open search takes it out.
  await page.evaluate(to => { location.hash = to }, address)
  await page.getByText('Couldn’t find that message.').waitFor()
  await page.locator('.unread-line').waitFor()
  await page.getByText('Couldn’t find that message.').waitFor({state: 'detached'})
  await page.goBack()
  await search.fill('')
  await page.getByRole('link', {name: /Busy room/}).locator('.badge').waitFor()
  step('a result that was deleted since says so, and nothing nobody saw counts as read')

  // Looking for one that never was takes over a second, so there is time to leave.
  await page.evaluate(address => { location.hash = address }, `${room}/message/${encodeURIComponent('$none')}`)
  await page.locator('.toast.waiting').waitFor()
  await page.goBack()
  await openRoom(page, /Secret plans/)
  await onScreen(message('line 80'))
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

  // Counts files in the browser's file storage that have a message's words in them.
  const filesWith = word => page.evaluate(async wanted => {
    const root = await navigator.storage.getDirectory?.().catch(() => null)
    const texts = []
    const read = async folder => {
      for await (const entry of folder.values()) {
        if (entry.kind === 'directory') await read(entry)
        else texts.push(await entry.getFile().then(file => file.text()).catch(() => '')) // it may be written to meanwhile
      }
    }
    if (root) await read(root)
    return texts.filter(text => text.includes(wanted)).length
  }, word)
  if (!(await filesWith('paddle'))) {
    assert.equal(browserName, 'webkit', 'the index must be on disk, or signing out isn’t tested')
    return step('this browser keeps no index on disk in a test, so there is none to delete')
  }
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

  await page.goto(`${app}/#/`)
  await signIn()
  await unlock()
  // A file that is written to while it's being read can't be read.
  await until('a new index', () => filesWith('paddle').catch(() => 0), 30_000)
  await signOut(page)
  assert.equal(await filesWith('paddle'), 0, 'no message may be left in the index')
  step('so does signing out')
}
