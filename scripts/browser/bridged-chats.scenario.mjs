// Chats of two that a bridge brings from elsewhere become direct chats, once it has filled them with old messages. Local accounts stand in for
// the bridge's bot, for people elsewhere, and for the second account that a bridge has for Alice. The page takes them for accounts on another server (`gate.renamed`).
import assert from 'node:assert/strict'
import {PASSWORD, until} from './fixture.mjs'

const SERVER = 'bridge.example.org'
const OLD = 12

export const run = async ({page, app, gate, homeserver, alice, bob, me, signIn, unlock, step, shot}) => {
  const aliceId = alice.getUserId()
  const on = token => async (method, path, body) => {
    const response = await fetch(`${homeserver}/_matrix/client/v3/${path}`, {method, headers: token ? {Authorization: `Bearer ${token}`} : {}, ...(body && {body: JSON.stringify(body)})})
    const answer = await response.json()
    assert(response.ok || response.status === 404, `${method} ${path}: ${JSON.stringify(answer)}`)
    return response.ok ? answer : null
  }
  const account = async (name, called) => {
    const username = `${name}-of-${me}`
    const {user_id: id, access_token: token} = await on('')('POST', 'register', {username, password: PASSWORD, auth: {type: 'm.login.dummy'}})
    gate.renamed.push([id, `@${username}:${SERVER}`])
    const ask = on(token)
    await ask('PUT', `profile/${encodeURIComponent(id)}/displayname`, {displayname: called})
    return {id, shown: `@${username}:${SERVER}`, ask, say: (roomId, body, at) => ask('PUT', `rooms/${encodeURIComponent(roomId)}/send/m.room.message/${crypto.randomUUID()}${at ? `?ts=${at}` : ''}`, {msgtype: 'm.text', body})}
  }
  const [bot, own, fay, max, rita, uma] = await Promise.all([['bot', 'Messenger bridge bot'], ['own', 'Alice (Messenger)'], ['fay', 'Fay'], ['max', 'Max'], ['rita', 'Rita'], ['uma', 'Uma']].map(given => account(...given)))
  /** As mautrix's bridges set one up. */
  const bridged = async (people, {isRequest = false, isLater = false, ...options} = {}) => {
    const {room_id: roomId} = await bot.ask('POST', 'createRoom', {
      preset: 'private_chat', invite: [...(isLater ? [] : [aliceId]), own.id, ...people.map(({id}) => id)], ...options,
      initial_state: [
        {type: 'm.bridge', state_key: 'fi.mau.meta://facebook/7', content: {
          bridgebot: bot.id, protocol: {id: 'facebook', displayname: 'Facebook Messenger'}, channel: {id: '7', ...(isRequest && {'com.beeper.message_request': true})},
          ...(people.length === 1 && {'com.beeper.room_type': 'dm'}),
        }},
        {type: 'io.element.functional_members', state_key: '', content: {service_members: [bot.id, own.id]}},
      ],
    })
    await Promise.all([own, ...people].map(({ask}) => ask('POST', `join/${encodeURIComponent(roomId)}`, {})))
    return roomId
  }
  const mine = on(alice.getAccessToken())
  // Groups notify only for mentions.
  for (const rule of ['.m.rule.message', '.m.rule.encrypted']) await mine('PUT', `pushrules/global/underride/${rule}/actions`, {actions: []})
  const [withFay, withMax, request, group] = await Promise.all([bridged([fay]), bridged([max]), bridged([rita], {isRequest: true}), bridged([fay, max, uma], {name: 'Hiking'})])
  const isIn = async roomId => (await mine('GET', 'joined_rooms')).joined_rooms.includes(roomId)
  const direct = async () => (await mine('GET', `user/${encodeURIComponent(aliceId)}/account_data/m.direct`)) ?? {}
  const modeOf = async roomId => {
    const {global: {room, override}} = await mine('GET', 'pushrules/')
    const isIts = ({rule_id: id}) => id === roomId
    return override.some(isIts) ? 'mute' : room.find(isIts)?.actions.includes('notify') ? 'all' : room.some(isIts) ? 'mentions' : null
  }
  const isDone = roomId => mine('GET', `user/${encodeURIComponent(aliceId)}/rooms/${encodeURIComponent(roomId)}/account_data/dev.achat.bridged_chat`)

  await page.goto(app)
  await signIn()
  await unlock()
  await page.goto(`${app}/#/screen/settings`)
  const settings = page.getByRole('region', {name: 'Invitations from your own server'})
  await settings.getByLabel('Name of the server').fill(SERVER)
  await settings.getByRole('button', {name: 'Add'}).click()
  await settings.getByRole('listitem').getByText(SERVER, {exact: true}).waitFor()
  await settings.scrollIntoViewIfNeeded()
  await shot('settings')
  for (const roomId of [withFay, withMax, group]) await until('the bridge’s chats to be accepted', () => isIn(roomId))
  await page.goto(`${app}/#/`)
  const row = name => page.locator('.room-list a, nav a').filter({has: page.locator('.room-name', {hasText: name})})
  await until('only the request to ask', async () => await page.getByText('You’re invited').count() === 1)
  await page.locator(`a[href="#/room/${encodeURIComponent(request)}"]`).click()
  await page.getByRole('main').getByRole('button', {name: 'Accept'}).click()
  await until('the request to be accepted by hand', () => isIn(request))
  await page.goto(`${app}/#/`)

  const old = Date.now() - 30 * 24 * 3_600_000
  await Promise.all([[fay, withFay], [max, withMax], [uma, group]].map(async ([who, roomId]) => {
    for (let i = 0; i < OLD; i++) await who.say(roomId, `from before ${i + 1}`, old + i * 60_000)
  }))
  await page.getByRole('link', {name: new RegExp(`Fay.*from before ${OLD}`, 's')}).waitFor()
  await page.getByRole('button', {name: 'Groups', exact: true}).click()
  await row('Fay').getByLabel('New messages, without notifications').waitFor()
  await shot('while-it-fills')
  await until('the calm to be noted', () => page.evaluate(ids => {
    const [, notes = ''] = Object.entries(localStorage).find(([key]) => key.startsWith('achat.calm ')) ?? []
    return ids.every(id => notes.includes(id))
  }, [withFay, withMax]), 40_000)
  assert.deepEqual([await direct().then(lists => Object.values(lists).flat().filter(id => [withFay, withMax].includes(id))), await modeOf(withFay)], [[], null])
  step('while the bridge fills a chat with old messages, it stays quiet')

  // These accounts have no keys, so what comes of confirming a real one is for the scenario `key-fetching-guards`.
  await page.goto(`${app}/#/screen/settings`)
  const bots = settings.getByRole('list', {name: 'Bots of your bridges'})
  await bots.getByText('come without their text').waitFor()
  assert.equal(await bots.getByRole('listitem').count(), 1)
  await bots.scrollIntoViewIfNeeded()
  await shot('bots')
  await bots.getByRole('button', {name: /is my bridge’s bot/}).click()
  await settings.getByRole('alert').getByText('doesn’t know the bot’s key yet').waitFor()
  await shot('bot-without-key')
  await page.goto(`${app}/#/`)
  step('Settings names the bridge’s bot, and confirms none without a key')

  // Two that are full before Alice joins them. One is from the bridge, and in the other it's news that she's there.
  const late = await bridged([uma], {isLater: true})
  await uma.say(late, 'from last month')
  const {room_id: club} = await bob.createRoom({name: 'Chess club'})
  await bob.sendTextMessage(club, 'from the founders')
  await uma.say(group, 'who brings the map?') // so that this is newer than both, but not than joining them
  await bot.ask('POST', `rooms/${encodeURIComponent(late)}/invite`, {user_id: aliceId})
  await until('the late one to be accepted', () => isIn(late))
  await bob.invite(club, aliceId)
  await row('Chess club').getByText('You’re invited').waitFor()
  await mine('POST', `join/${encodeURIComponent(club)}`, {})
  await row('Uma').getByText('from last month').waitFor()
  // Not `allInnerTexts`: a row that hasn't been drawn yet has none (`content-visibility`), so right after a start no name would be found.
  const place = async name => (await page.locator('.room-name').allTextContents()).findIndex(text => text.includes(name))
  await until('the club above and Uma below', async () => await place('Chess club') === 0 && await place('Uma') > await place('Hiking'))
  assert.equal(await row('Chess club').getByText('from the founders').count(), 0)
  // Every order of the list since the start, because looking from here is often too late.
  await page.addInitScript(() => {
    const orders = window.testOrders = []
    const watching = new MutationObserver(() => {
      const rows = [...document.querySelectorAll('.room-name')].map(name => name.closest('a').textContent)
      if (rows.length) orders.push(rows)
      if (rows.some(row => row.includes('from last month'))) watching.disconnect()
    })
    watching.observe(document, {childList: true, subtree: true, characterData: true})
  })
  await page.reload()
  await row('Uma').getByText('from last month').waitFor()
  // The engine can list a room before it knows its newest event.
  const orders = (await page.evaluate(() => window.testOrders)).map(rows => [rows.findIndex(text => text.includes('who brings the map?')), rows.findIndex(text => text.includes('Uma') && !text.includes('Hiking'))]).filter(places => !places.includes(-1))
  assert.ok(orders.length > 0 && orders.every(([hiking, uma]) => uma > hiking), `at once after a start, before anything is looked up: ${JSON.stringify(orders)}`)
  await until('the club to be above again', async () => await place('Chess club') === 0)
  await shot('joined-late')
  step('a chat that was full before she joined goes by its last message, but another room by her joining')

  await page.goto(`${app}/#/room/${encodeURIComponent(withMax)}`)
  await mine('PUT', `pushrules/global/room/${encodeURIComponent(withMax)}`, {actions: []})
  // Eleven minutes later. It can't be tried by the page's clock, because the engine has its own.
  await page.evaluate(ms => Object.keys(localStorage).filter(key => key.startsWith('achat.calm ')).forEach(key =>
    localStorage.setItem(key, JSON.stringify(Object.fromEntries(Object.entries(JSON.parse(localStorage.getItem(key))).map(([id, note]) => [id, {...note, since: note.since - ms}]))))), 11 * 60_000)
  await page.goto('about:blank')
  await page.goto(app)
  for (const roomId of [withFay, withMax]) await until('a calm chat to be made direct', () => isDone(roomId), 60_000)
  const silent = (await mine('GET', 'pushrules/')).global.override.filter(({conditions = []}) => conditions.some(({value}) => value === own.id))
  assert.deepEqual(silent.map(({actions, enabled}) => [actions, enabled]), [[[], true], [[], true]], 'what she writes elsewhere makes no sound')
  const lists = await direct()
  assert.deepEqual([lists[fay.id], lists[max.id]], [[withFay], [withMax]])
  assert.deepEqual([withFay, group, request].filter(roomId => Object.values(lists).flat().includes(roomId)), [withFay], 'neither the group nor the request')
  assert.deepEqual([await modeOf(withFay), await modeOf(withMax), await modeOf(group), await modeOf(request)], ['all', 'mentions', null, null])
  step('once nothing came for a while, also while achat was closed, it’s a direct chat that notifies, unless Alice had chosen something for it')

  await page.getByRole('button', {name: 'People', exact: true}).click()
  await row('Fay').waitFor()
  await row('Max').waitFor()
  assert.deepEqual([await row('Hiking').count(), await row('Rita').count()], [0, 0])
  await fay.say(withFay, 'Are you coming?')
  await page.getByRole('link', {name: /Fay.*Are you coming/s}).locator('.badge:not(.dot)').waitFor()
  await own.say(withFay, 'Yes, at eight')
  await page.getByRole('link', {name: /Fay.*Yes, at eight/s}).locator('.badge', {hasText: /^1$/}).waitFor()
  await shot('people')
  await page.goto(`${app}/#/room/${encodeURIComponent(withFay)}`)
  await page.getByRole('heading', {name: 'Fay'}).getByRole('link').click()
  await page.getByRole('radio', {name: 'All'}).and(page.locator(':checked')).waitFor()
  await shot('its-page')
  step('it’s under “People”, a new message counts, but not one that Alice wrote elsewhere, and its page says that it notifies')

  const open = page.getByRole('link', {name: /Fay/}).first()
  await page.goto(`${app}/#/`)
  await open.click({button: 'right'})
  await page.getByRole('button', {name: 'Turn notifications off'}).click()
  await until('it to be off', async () => await modeOf(withFay) === 'mute')
  await open.click({button: 'right'})
  await page.getByRole('button', {name: 'Turn notifications on'}).click()
  await until('it to notify again', async () => await modeOf(withFay) === 'all')
  step('turned off and on, it notifies as before')

  const before = (await mine('GET', 'joined_rooms')).joined_rooms.length
  await page.goto(`${app}/#/screen/join/${encodeURIComponent(`https://matrix.to/#/${fay.shown}`)}`)
  await page.getByRole('button', {name: 'Send a message'}).click()
  await page.getByText('Are you coming?').first().waitFor()
  await until('the address of the chat', () => page.url().includes(encodeURIComponent(withFay)))
  assert.equal((await mine('GET', 'joined_rooms')).joined_rooms.length, before)
  step('“Send a message” leads there, although the bridge’s helpers are in it')
}
