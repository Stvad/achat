// Signing in, reading, sending, history, notifications and signing out.
import assert from 'node:assert/strict'
import {PASSWORD, assertStill, chooseFiles, encryption, inConversation, inTens, indexFilesWith, isBesideRooms, keptPaths, openSettings, plainText, post, pretendPush, rowsInSight, signOut, until, uploadEncrypted} from './fixture.mjs'

export const prepare = pretendPush

export const run = async ({homeserver, browserName, app, gate, context, page, me, alice, bob, recoveryKey, roomId, signIn, step, shot}) => {
  // Long enough for three pages of history: 20 from the first sync, then 40 at a time.
  const {room_id: longRoom} = await alice.createRoom({name: 'Long read'})
  await inTens(90, i => plainText(alice, longRoom, `line ${i}`))

  await page.goto(app)
  // What the matrix-js-sdk version of achat left behind on this device.
  const old = await (await post(`${homeserver}/_matrix/client/v3/login`, null,
    {type: 'm.login.password', identifier: {type: 'm.id.user', user: me}, password: PASSWORD})).json()
  await page.evaluate(async ({homeserverUrl, user_id: userId, device_id: deviceId, access_token: accessToken}) => {
    localStorage.setItem('achat.session', JSON.stringify({homeserverUrl, userId, deviceId, accessToken}))
    for (const name of [`matrix-js-sdk:achat-sync:${userId}:${deviceId}`, `achat-crypto:${userId}:${deviceId}::matrix-sdk-crypto`])
      await new Promise(resolve => (indexedDB.open(name).onsuccess = event => { event.target.result.close(); resolve() }))
  }, {...old, homeserverUrl: gate.url})
  const oldVersionLeft = () => page.evaluate(async () => [
    ...(localStorage.getItem('achat.session') ? ['session'] : []),
    ...(await indexedDB.databases()).map(d => d.name).filter(name => /achat-(sync|crypto):/.test(name)),
  ])
  await page.getByLabel('Server', {exact: true}).fill(gate.url)
  await page.getByRole('button', {name: 'Continue'}).click()
  await page.getByLabel('Username').fill(me)
  await page.getByLabel('Password').fill(PASSWORD)
  await shot('sign-in')
  await page.getByRole('button', {name: 'Sign in'}).click()

  await page.getByRole('link', {name: /Secret plans/}).waitFor()
  const ask = page.getByText('Get notified about new messages')
  if (await page.evaluate(() => 'PushManager' in window && 'Notification' in window)) {
    await ask.waitFor()
    await shot('ask')
    await page.getByRole('button', {name: 'Not now'}).click()
    await ask.waitFor({state: 'detached'})
    await (await openSettings(page)).getByText('Notifications are off.').waitFor()
    await page.goBack()
    step('asks once about notifications')
  } else step('has no push, so the question is not tested here')
  const settings = await openSettings(page)
  assert.match(await settings.getByRole('link', {name: 'Source code'}).getAttribute('href'), /^https:\/\/github\.com\/Stvad\/achat\/tree\/[0-9a-f]{7,}$/)
  await shot('settings')
  await page.emulateMedia({colorScheme: 'dark'})
  await shot('settings-dark')
  await page.emulateMedia({colorScheme: null})
  await page.setViewportSize({width: 1280, height: 800})
  await shot('settings-wide')
  await isBesideRooms(page, 'Settings')
  await page.getByRole('link', {name: /Secret plans/}).click()
  await settings.waitFor({state: 'detached'})
  await openSettings(page)
  await page.getByRole('link', {name: 'Close settings'}).click()
  await settings.waitFor({state: 'detached'})
  for (let i = 0; i < 3; i++) await page.goBack()
  await settings.waitFor()
  await page.setViewportSize({width: 390, height: 844})
  await page.goBack()
  await settings.waitFor({state: 'detached'})
  step('Settings offers the source of this version, and going back closes it')

  await page.getByRole('link', {name: /Secret plans/}).click()
  await page.getByText('Can’t decrypt this yet').waitFor()
  step('a new device can’t read old messages')
  assert.equal((await oldVersionLeft()).length, 3, 'the old keys must stay until the backup can be read')
  await page.getByRole('link', {name: 'Back to rooms'}).click()

  await page.getByRole('button', {name: 'Enter recovery key'}).click()
  await page.getByLabel('Recovery key or passphrase').fill('wrong key')
  await page.getByRole('button', {name: 'Unlock'}).click()
  await page.getByText('doesn’t match this account').waitFor()
  await page.getByLabel('Recovery key or passphrase').fill(recoveryKey)
  await page.getByRole('button', {name: 'Unlock'}).click()
  await page.getByRole('button', {name: 'Enter recovery key'}).or(page.getByLabel('Recovery key or passphrase')).waitFor({state: 'detached'})
  await shot('rooms')
  await page.getByRole('link', {name: /Secret plans/}).click()
  await inConversation(page, 'written before achat existed').waitFor()
  step('the recovery key unlocks them')
  assert.equal((await oldVersionLeft()).length, 3, 'nothing may be erased without asking')
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await shot('old-version')
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', {name: 'Delete the old copy'}).click()
  await until('the old version’s data to go', async () => (await oldVersionLeft()).length === 0)
  await page.getByRole('link', {name: /Secret plans/}).click()
  const whoami = await fetch(`${homeserver}/_matrix/client/v3/account/whoami`, {headers: {Authorization: `Bearer ${old.access_token}`}})
  assert.equal(whoami.status, 401, 'the old session must end')
  step('the old version’s login, messages and keys go once you say so')

  const restored = page.getByRole('listitem').filter({hasText: 'written before achat existed'})
  const sign = restored.getByRole('button', {name: 'About this message'})
  const explanation = restored.locator('.trust', {hasText: 'Most messages from before you signed in here say this'})
  await sign.waitFor()
  assert.equal(await explanation.count(), 0, 'the reason stays out of the way')
  await sign.click()
  await explanation.waitFor()
  await shot('sign')
  await sign.click()
  await explanation.waitFor({state: 'detached'})
  await shot('sign-closed')
  step('a restored message carries a small sign that explains itself')

  await page.getByLabel('Message', {exact: true}).fill('hello from achat')
  await page.getByRole('button', {name: 'Send'}).click()
  const received = await until('Bob to read achat’s message', () => bob.getRoom(roomId).getLiveTimeline().getEvents()
    .find(e => e.getContent().body === 'hello from achat'))
  assert.equal(received.getWireType(), 'm.room.encrypted')
  const {event_id: replyId} = await bob.sendTextMessage(roomId, 'got it, see https://example.com')
  await page.getByRole('link', {name: 'https://example.com'}).waitFor()
  await bob.sendEvent(roomId, 'm.room.message', {
    msgtype: 'm.text', body: '* fixed typo', 'm.new_content': {msgtype: 'm.text', body: 'fixed typo'},
    'm.relates_to': {rel_type: 'm.replace', event_id: replyId},
  })
  await bob.sendEvent(roomId, 'm.reaction', {'m.relates_to': {rel_type: 'm.annotation', event_id: received.getId(), key: '🎉'}})
  await inConversation(page, 'fixed typo').waitFor()
  await page.getByText('🎉 1').waitFor()
  step('messages, edits and reactions work both ways, encrypted')

  assert.equal((await plainText(bob, roomId, 'psst, in the clear')).status, 200)
  const clear = page.getByRole('listitem').filter({hasText: 'psst, in the clear'})
  await clear.getByText('Not encrypted').waitFor()
  assert.equal(await page.getByRole('listitem').getByText('Not encrypted').count(), 1, 'encrypted messages must not be flagged')
  step('a message the server could have forged is flagged')

  await chooseFiles(page, 'public/icon-192.png')
  await page.getByRole('dialog', {name: 'Send files'}).getByRole('button', {name: 'Send', exact: true}).click()
  const image = page.getByRole('img', {name: 'icon-192.png'})
  await image.waitFor()
  await until('the image to draw', () => image.evaluate(element => element.naturalWidth === 192))
  const sent = await until('Bob to get the file', () => bob.getRoom(roomId).getLiveTimeline().getEvents()
    .find(e => e.getContent().msgtype === 'm.image'))
  assert.ok(sent.getContent().file?.key && !sent.getContent().url, 'the file must be encrypted')
  // From Bob, because our own file can come from this device's cache.
  const file = await uploadEncrypted(bob, Buffer.from('<script>alert(1)</script>'))
  await bob.sendEvent(roomId, 'm.room.message', {msgtype: 'm.file', body: 'page.html', filename: 'page.html', file, info: {mimetype: 'text/html'}})
  await page.evaluate(() => {
    // Pictures that are still loading go through here too, so keep only the file with the script.
    const keep = async blob => { if ((await blob.text()).startsWith('<script>')) window.savedType = blob.type }
    const real = URL.createObjectURL
    URL.createObjectURL = blob => {
      void keep(blob)
      return real.call(URL, blob)
    }
    // Where files can be shared, a phone gets its share sheet instead of a download.
    if (navigator.share) navigator.share = async ({files}) => keep(files[0])
  })
  await page.getByRole('button', {name: 'Save page.html'}).click()
  assert.equal(await until('the file to arrive', () => page.evaluate(() => window.savedType)), 'application/octet-stream', 'a sender must not choose a type that can run script')
  step('files are sent encrypted, and decrypt')

  await shot('room')

  const address = page.url()
  await page.goto(`${app}/#state=stale&code=abc`) // an old link for signing in, which must not get in the way
  await page.reload()
  await page.getByRole('link', {name: /Secret plans/}).waitFor()
  await page.goto(address)
  await inConversation(page, 'hello from achat').waitFor()
  await page.evaluate(() => navigator.serviceWorker.ready)
  assert.equal(await ask.count(), 0, '“Not now” must last')
  gate.keyUploads = 0 // what the app itself sends, because Alice's other device backs up too
  const {room_id: later} = await bob.createRoom({name: 'Made later', invite: [alice.getUserId()], initial_state: [encryption]})
  await alice.joinRoom(later)
  await until('Bob to see Alice', () => bob.getRoom(later)?.getJoinedMemberCount() === 2) // or his app doesn't give her devices the key
  await bob.sendTextMessage(later, 'its key must be backed up too')
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await page.getByRole('link', {name: /Made later/}).click()
  await inConversation(page, 'its key must be backed up too').waitFor()
  await until('the new key to be backed up', () => gate.keyUploads > 0, 15_000)
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await page.getByRole('link', {name: /Secret plans/}).click()
  step('a reload keeps the session and keys, and new keys still go to the backup')

  if (browserName === 'chromium') {
    const pushers = async () => (await (await fetch(`${homeserver}/_matrix/client/v3/pushers`, {headers: {Authorization: `Bearer ${gate.token}`}})).json()).pushers
      .map(({kind, app_id, pushkey, data}) => ({kind, app_id, pushkey, data}))
    // worker/matrixPush.ts reads `endpoint` and `auth`. The engine adds the rest; docs/architecture.md says who learns it.
    const userId = alice.getUserId()
    const expected = [{kind: 'http', app_id: 'dev.achat.web', pushkey: 'key-1',
      data: {url: `${app.replace('http:', 'https:')}/_matrix/push/v1/notify`, endpoint: 'https://push.example/device', auth: 'auth-secret',
        p256dh: 'key-1', user_id: userId, default_payload: {user_id: userId}}}]
    await page.getByRole('link', {name: 'Back to rooms'}).click()
    await openSettings(page)
    await page.getByRole('button', {name: 'Turn on'}).click()
    await page.getByText('Notifications are on.').waitFor()
    await page.evaluate(async () => {
      const tap = {agent: 'Browser/1', windows: [{visible: false, focused: false, frozen: false}], looked: 8}
      await (await self.keptForNotifications.open()).put('/taps', Response.json([
        {...tap, at: 1, tried: [{did: 'focus', ended: 'done', ms: 31}, {did: 'open', ended: 'InvalidAccessError', ms: 1}], up: false, ms: 11_300},
        {...tap, at: 2, tried: [{did: 'open'}], up: true, ms: 640},
      ]))
      const text = {agent: 'Browser/1', windows: [], why: 'no key', looked: 21, ms: 48}
      await (await self.keptForNotifications.open()).put('/texts', Response.json({since: 1, shown: 41, notes: [
        {...text, at: 1}, {...text, at: 2, windows: [{visible: false, focused: false, frozen: true}], ms: 1012, later: null},
      ]}))
    })
    const texts = page.locator('details', {hasText: 'Notifications without the text'})
    await texts.locator('summary').click()
    await texts.getByText('the key wasn’t on this device yet').waitFor()
    await texts.scrollIntoViewIfNeeded()
    await shot('missing-texts')
    const taps = page.locator('details', {hasText: 'Last taps on notifications'})
    await taps.locator('summary').click()
    await taps.getByText('achat didn’t come up').waitFor()
    await taps.scrollIntoViewIfNeeded()
    await shot('last-taps')
    assert.deepEqual(await pushers(), expected)
    await shot('notifications')
    const certain = page.getByRole('checkbox', {name: 'Show the text only if it’s certain who wrote it'})
    const shows = async () => (await (await (await self.keptForNotifications.open()).match('/show'))?.json())?.onlyCertain ?? false
    assert.equal(await certain.isChecked(), false)
    await certain.check()
    await until('the service worker’s part to know', () => page.evaluate(shows))
    await certain.scrollIntoViewIfNeeded()
    await shot('only-certain')
    await certain.uncheck()
    await until('it to know that, too', async () => !await page.evaluate(shows))
    await page.getByRole('radio', {name: 'Only that something came'}).check()
    await until('the server to hear of it', async () => (await pushers())[0]?.data.format === 'event_id_only')
    await page.getByRole('radio', {name: 'Name and message'}).check()
    await until('the server to hear of it', async () => !('format' in (await pushers())[0].data))
    await page.goBack()
    gate.pushersSet = 0
    await page.reload()
    await until('it to register again', () => gate.pushersSet > 0)
    assert.deepEqual(await pushers(), expected, 'a subscription that still works must be kept')
    await openSettings(page)
    await page.getByRole('region', {name: 'Notifications'}).getByRole('button', {name: 'Turn off'}).click()
    await page.getByText('Notifications are off.').waitFor()
    assert.deepEqual(await pushers(), [])
    await page.goBack()
    step('notifications are registered with the server, kept, and turned off')
    await page.getByRole('link', {name: /Secret plans/}).click()
  }

  // A page of history with nothing to show must not stop the loading: a page is 40, so rename the room 45 times.
  await inTens(44, i => alice.setRoomName(roomId, `Name ${i + 1}`))
  await alice.setRoomName(roomId, 'Secret plans')
  // Then miss more messages than one sync returns, which is 20.
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await context.setOffline(true)
  await inTens(29, i => bob.sendTextMessage(roomId, `missed ${i + 1}.`))
  await bob.sendTextMessage(roomId, 'missed 30.')
  await context.setOffline(false)
  await page.getByRole('link', {name: /Secret plans.*missed 30\./s}).click()
  const timeline = page.locator('.timeline')
  await timeline.getByText('missed 30.', {exact: true}).waitFor()
  await until('the whole history', async () => {
    await timeline.evaluate(element => { element.scrollTop = 0 })
    return page.getByText('Start of the conversation').isVisible()
  })
  const wanted = ['written before achat existed', ...Array.from({length: 30}, (_, i) => `missed ${i + 1}.`)]
  let missing
  await until('every message', async () => {
    const seen = await page.locator('.message .text').allInnerTexts()
    missing = wanted.filter(text => !seen.includes(text))
    return missing.length === 0
  }, 3000).catch(() => assert.deepEqual(missing, [], 'no message may vanish after a gap'))
  // The same again without leaving the room, which had already reached its start.
  await context.setOffline(true)
  await inTens(24, i => bob.sendTextMessage(roomId, `missed ${i + 31}.`))
  await bob.sendTextMessage(roomId, 'missed 55.')
  await context.setOffline(false)
  await timeline.getByText('missed 55.', {exact: true}).waitFor()
  await until('the second gap to fill', async () => {
    await timeline.evaluate(element => { element.scrollTop = 0 })
    const seen = await timeline.locator('.text').allInnerTexts()
    return Array.from({length: 55}, (_, i) => `missed ${i + 1}.`).every(text => seen.includes(text))
  })
  step('nothing is lost after being offline, and all history loads')

  const reading = timeline.getByText('missed 20.', {exact: true})
  await reading.evaluate(element => element.scrollIntoView({block: 'center'}))
  const before = await rowsInSight(timeline)
  await bob.sendTextMessage(roomId, 'arrives while reading')
  await timeline.getByText('arrives while reading').waitFor({state: 'attached'})
  assertStill(before, await rowsInSight(timeline), 'when a message came')
  step('a new message doesn’t move what you’re reading')

  const second = await context.newPage()
  await second.goto(app)
  await second.getByRole('button', {name: 'Use it here'}).click()
  await second.getByRole('link', {name: /Secret plans/}).waitFor()
  await page.getByText('achat moved to another tab').waitFor()
  await second.close()
  await page.getByRole('button', {name: 'Check again'}).click()
  await inConversation(page, 'arrives while reading').waitFor()
  step('only one tab runs at a time')

  // Hold back a page of history, so there's a moment to measure before it lands above.
  const letThrough = gate.holdSecondPage()
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await page.getByRole('link', {name: /Long read/}).click()
  await until('a second page to be asked for', async () => {
    await timeline.evaluate(element => { element.scrollTop = 0 })
    return gate.pagesAsked > 1
  })
  const settled = () => page.evaluate(() => new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done))))
  await until('the first page to be drawn, so that there is something to scroll', () => timeline.evaluate(e => {
    e.scrollTop = 0 // again, because with nothing drawn yet the app rightly follows the bottom
    return e.scrollHeight - e.clientHeight - e.scrollTop > 100
  }))
  await settled()
  const top = await page.locator('.message').first().elementHandle()
  const count = await page.locator('.message').count()
  const topBefore = (await top.boundingBox()).y
  letThrough()
  await until('older messages above', async () => (await page.locator('.message').count()) > count)
  await settled()
  assert.ok(Math.abs((await top.boundingBox()).y - topBefore) < 2, 'older messages must not push the text away')
  step('older messages load without moving what you’re reading')
  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await page.getByRole('link', {name: /Secret plans/}).click()

  await page.getByRole('link', {name: 'Back to rooms'}).click()
  await page.evaluate(async () => (await self.keptForNotifications.make()).put('/rooms', new Response('{}')))
  await page.evaluate(() => localStorage.setItem('achat.quick-reactions', '[]'))
  await page.evaluate(() => localStorage.setItem('achat.skin-tone', '3'))
  // It has to be there first, or nothing is tried.
  await until('the search index to be on disk', () => indexFilesWith(page, 'existed').catch(() => 0), 30_000)
  await signOut(page)
  assert.equal(await indexFilesWith(page, 'existed'), 0, 'no message may be left in the search index')
  const databases = () => page.evaluate(async () => (await indexedDB.databases()).map(d => d.name).filter(name => name !== 'kept-for-notifications')) // that one is emptied
  // The sign-in screen has a new engine ready, with an empty place for the next session.
  assert.deepEqual(await databases(), ['achat-session'])
  assert.equal(await page.evaluate(() => new Promise(resolve => {
    indexedDB.open('achat-session').onsuccess = ({target: {result: db}}) => {
      db.transaction('session').objectStore('session').count().onsuccess = event => { db.close(); resolve(event.target.result) }
    }
  })), 0)
  assert.deepEqual([await page.evaluate(() => caches.has('achat-room-names-v1')), await keptPaths(page)], [false, []])
  assert.equal(await page.evaluate(() => localStorage.getItem('achat.quick-reactions')), null)
  assert.equal(await page.evaluate(() => localStorage.getItem('achat.skin-tone')), null)
  step('signing out leaves no keys or messages behind')

  await signIn()
  await page.getByRole('link', {name: /Secret plans/}).click()
  await bob.sendTextMessage(roomId, 'read before the forced sign-out')
  await inConversation(page, 'read before the forced sign-out').waitFor()
  await until('a new search index, after the one that was deleted', () => indexFilesWith(page, 'read before').catch(() => 0), 30_000)
  const accountStores = async () => (await databases()).filter(name => name.startsWith('achat-account')).sort()
  const forceSignOut = async () => {
    await page.getByRole('link', {name: 'Back to rooms'}).click()
    const stores = await accountStores()
    assert.notDeepEqual(stores, [])
    assert.equal((await post(`${homeserver}/_matrix/client/v3/logout`, gate.token)).status, 200)
    await page.getByText('this device was signed out').waitFor()
    assert.deepEqual(await accountStores(), stores, 'nothing may be erased without asking')
  }
  await forceSignOut()
  await page.reload()
  await page.getByText('Your messages and keys are still here').waitFor()
  await shot('forced-sign-out')
  await page.getByRole('button', {name: 'Sign in again'}).click()
  await signIn()
  await page.getByRole('link', {name: /Secret plans/}).click()
  await inConversation(page, 'read before the forced sign-out').waitFor()
  step('after a forced sign-out, signing in again keeps your messages and keys')

  await forceSignOut()
  // The question comes a moment after the click, once it's known whose keys are here.
  await Promise.all([
    page.waitForEvent('dialog').then(dialog => dialog.dismiss()),
    page.getByRole('button', {name: 'Erase them instead'}).click(),
  ])
  assert.notDeepEqual(await accountStores(), [], 'nothing may be erased without asking')
  // As an engine does that is slow to let go. Only a new page gets rid of it. A search index that's held open: `search`.
  await page.evaluate(() => new Promise(resolve => { indexedDB.open('achat-session').onsuccess = ({target}) => { window.stillOpen = target.result; resolve() } }))
  page.once('dialog', dialog => dialog.accept())
  await page.getByRole('button', {name: 'Erase them instead'}).click()
  await page.getByLabel('Server', {exact: true}).waitFor({timeout: 30_000}) // WebKit's storage can take its time
  assert.equal(await page.evaluate(() => 'stillOpen' in window), false, 'this isn’t a new page, so going on in one isn’t tested')
  assert.deepEqual(await databases(), ['achat-session'])
  step('erasing asks first, and goes on in a new page when something keeps a database open')
  await page.evaluate(() => new Promise(resolve => {
    localStorage.setItem('achat.erasing', 'true')
    indexedDB.open('achat-account-left').onsuccess = ({target}) => { target.result.close(); resolve() }
  }))
  await page.reload()
  await page.getByLabel('Server', {exact: true}).waitFor()
  assert.deepEqual(await databases(), ['achat-session'])
  assert.equal(await page.evaluate(() => localStorage.getItem('achat.erasing')), null)
  await signIn()
  step('and at the next start if achat was closed meanwhile, and then somebody can sign in')
}
