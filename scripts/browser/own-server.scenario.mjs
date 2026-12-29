// Invitations from a server that the person named are accepted by themselves, except message requests. Bob stands in for the bot of a bridge. All
// here are on one server, the one of Alice's account. So what a sync brings of his invitations is changed on the way to achat: they come
// from another server, but for one of them.
import assert from 'node:assert/strict'
import {fillSignIn, hold, until} from './fixture.mjs'

const [CHATS, GROUPS] = [18, 6]
/** As mautrix's bridges write it. Only a request has the mark. */
const says = isRequest => ({type: 'm.bridge', state_key: 'fi.mau.meta://facebook/7', content: {
  bridgebot: '@bot:localhost', protocol: {id: 'facebook', displayname: 'Facebook Messenger'}, channel: {id: '7', ...(isRequest && {'com.beeper.message_request': true})},
}})

export const run = async ({page, app, gate, homeserver, alice, bob, me, context, signIn, unlock, step, shot}) => {
  const aliceId = alice.getUserId()
  const ask = async path => (await fetch(`${homeserver}/_matrix/client/v3/${path}`, {headers: {Authorization: `Bearer ${alice.getAccessToken()}`}})).json()
  const joined = async () => new Set((await ask('joined_rooms')).joined_rooms)
  const areIn = (what, ids) => until(`${what} to be accepted`, async () => { const all = await joined(); return ids.every(id => all.has(id)) }, 60_000)
  /** Straight from the server, because a client can know an older list. */
  const areDirect = async (what, ids) => {
    let missing
    await until(`${what} to be direct chats`, async () => {
      const lists = Object.values(await ask(`user/${encodeURIComponent(aliceId)}/account_data/m.direct`)).flat()
      missing = ids.filter(id => !lists.includes(id))
      return !missing.length
    }, 30_000).catch(error => { throw new Error(`${error.message}: ${missing.length} of ${ids.length} aren’t, the first is number ${ids.indexOf(missing[0]) + 1}`) })
  }
  const invite = async ({bridge = says(false), ...options}) => (await bob.createRoom({invite: [aliceId], initial_state: bridge ? [bridge] : [], ...options})).room_id
  const many = (count, options) => Promise.all(Array.from({length: count}, (_, i) => invite(options(i))))
  const chat = kind => i => ({name: `${kind} ${i + 1}`, is_direct: true, preset: 'trusted_private_chat'})
  const [chats, groups, declined] = await Promise.all([many(CHATS, chat('Friend')), many(GROUPS, i => ({name: `Group ${i + 1}`})), invite({name: 'Not for me'}),
    invite({name: 'A stranger', bridge: says(true), is_direct: true}), invite({name: 'Who knows', bridge: null}), invite({name: 'The bridge', bridge: null, creation_content: {type: 'm.space'}})])
  const others = await invite({name: 'From elsewhere'})
  const asking = 3
  await bob.sendTextMessage(chats[0], 'from before')

  const elsewhere = new Set()
  elsewhere.add(others)
  gate.changeSync = ({rooms = {}}) => Object.entries(rooms).forEach(([id, {invite_state: events = []}]) => events
    .filter(({type, state_key: who}) => type === 'm.room.member' && who === aliceId && !elsewhere.has(id)).forEach(event => { event.sender = '@bot:bridge.example.org' }))
  await page.goto(app)
  await signIn()
  await unlock()
  const invited = on => on.getByText('You’re invited')
  await until('all invitations', async () => await invited(page).count() === CHATS + GROUPS + 1 + asking)
  await shot('waiting')

  const settings = page.getByRole('region', {name: 'Invitations from your own server'})
  const add = async name => {
    await settings.getByLabel('Name of the server').fill(name)
    await settings.getByRole('button', {name: 'Add'}).click()
  }
  const toList = async () => {
    await page.goto(`${app}/#/`)
    await page.getByRole('link', {name: 'New chat'}).waitFor()
  }
  await page.goto(`${app}/#/screen/settings`)
  await add('my bridge')
  await settings.getByRole('alert').getByText(/isn’t the name of a server/).waitFor()
  await add('localhost')
  await settings.getByRole('alert').getByText('localhost is the server of your own account.').waitFor()
  await add('Example.org')
  await settings.getByRole('listitem').getByText('example.org', {exact: true}).waitFor()
  await settings.scrollIntoViewIfNeeded()
  await shot('settings')
  await toList()
  // With the setting, so that it's noted as a no.
  await page.getByRole('link', {name: /Not for me/}).click()
  await page.getByRole('main').getByRole('button', {name: 'Decline'}).click() // the space has one, too
  await page.getByRole('link', {name: /Not for me/}).waitFor({state: 'detached'})
  await until('the no to be noted', async () => (await ask(`user/${encodeURIComponent(aliceId)}/account_data/dev.achat.left_rooms`)).rooms?.includes(declined))
  assert.equal((await joined()).size, 1, 'nothing from another server is accepted')
  step('a server can be named, and invitations from others wait as before')

  let [now, most, refused] = [0, 0, false]
  const joins = []
  const receipts = []
  gate.meddle = ({path, ended}) => {
    if (/\/(receipt|read_markers)/.test(path)) receipts.push(path)
    if (!/\/join\//.test(path)) return
    joins.push(path)
    most = Math.max(most, ++now)
    void ended.then(() => now--)
    if (joins.length !== 4 || refused) return
    refused = true
    return {status: 429, json: {errcode: 'M_LIMIT_EXCEEDED', error: 'Too Many Requests', retry_after_ms: 1500}}
  }
  await page.goto(`${app}/#/screen/settings`)
  await add('bridge.example.org')
  await settings.getByRole('listitem').getByText('bridge.example.org', {exact: true}).waitFor()
  await areIn('all that waited', [...chats, ...groups])
  await toList()
  await until('the others to be left', async () => await invited(page).count() === asking)
  for (const name of [/A stranger/, /Who knows/, /From elsewhere/]) await page.getByRole('link', {name}).getByText('You’re invited').waitFor()
  await page.getByText('invited you to the space “The bridge”').waitFor()
  await shot('requests')
  assert.equal(joins.length, CHATS + GROUPS + 1, 'each is asked for once, and the refused one again')
  assert.equal(most, 1, 'one after the other')
  assert.deepEqual(receipts, [], 'nothing counts as read')
  step('all that wait are accepted one after the other, also after the server was asked too often, but no message request and nothing that the bridge says nothing about')

  await areDirect('Bob’s chats', chats)
  await page.getByRole('button', {name: 'People', exact: true}).click()
  await until('them under “People”', async () => await page.locator('.room-name').getByText(/^Friend/).count() === CHATS)
  await shot('people')
  assert.equal(await page.locator('.room-name').getByText(/^Group/).count(), 0)
  await page.getByRole('button', {name: 'People', exact: true}).click()
  step('direct chats are still direct, and groups are groups')

  await bob.invite(declined, aliceId)
  const [later] = await many(1, () => ({name: 'Later'}))
  await areIn('a new one', [later])
  await page.getByRole('link', {name: /Not for me/}).getByText('You’re invited').waitFor()
  await until('the list to say so', async () => await invited(page).count() === 1 + asking)
  await shot('declined-before')
  step('a new one is accepted when it comes, but not to a chat that was declined')

  let begun = false
  gate.meddle = ({method, path}) => {
    if (method !== 'PUT' || !path.endsWith('/account_data/m.direct')) return
    begun = true
    return {before: () => new Promise(() => {}), status: 503, json: {errcode: 'M_UNKNOWN', error: 'Never arrives'}}
  }
  const [cut] = await many(1, chat('Cut off'))
  await until('it to be accepted, but not noted as direct', () => begun)
  gate.meddle = null
  await page.reload()
  await areDirect('the one that was cut off', [cut])
  step('a chat stays direct also when achat is closed in the middle of accepting it')

  const other = await context.browser().newContext({viewport: {width: 390, height: 844}})
  const phone = await other.newPage()
  await phone.goto(app)
  await fillSignIn(phone, gate.url, me)
  await phone.getByRole('link', {name: /Later/}).waitFor()
  const more = await many(12, chat('Colleague'))
  await areIn('those that came to both devices', more)
  await areDirect('they', more)
  await areDirect('those from before', chats)
  for (const device of [page, phone]) {
    await until('it to show them', async () => await device.locator('.room-name').getByText(/^Colleague/).count() === more.length && await invited(device).count() === 1 + asking)
    assert.equal(await device.getByRole('alert').count(), 0)
  }
  await other.close()
  step('two devices that accept the same ones at the same time get along')

  await page.goto(`${app}/#/screen/settings`)
  await settings.getByRole('button', {name: 'Remove bridge.example.org'}).click()
  await settings.getByRole('listitem').getByText('bridge.example.org', {exact: true}).waitFor({state: 'detached'})
  await toList()
  await invite({name: 'One more'})
  await page.getByRole('link', {name: /One more/}).getByText('You’re invited').waitFor()
  step('once the server is taken out, its invitations ask again')

  const [byHand] = await many(1, chat('By hand'))
  await page.getByRole('link', {name: /By hand/}).click()
  const accept = page.getByRole('main').getByRole('button', {name: 'Accept'})
  await accept.waitFor()
  const hearAgain = hold(gate, 'syncsHeld')
  const lists = await ask(`user/${encodeURIComponent(aliceId)}/account_data/m.direct`)
  await alice.setAccountData('m.direct', {...lists, '@friend:example.org': ['!begun-elsewhere:example.org']})
  await accept.click()
  await areIn('the one accepted by hand', [byHand])
  hearAgain()
  await areDirect('that, and a chat with a friend that achat hadn’t heard of', [byHand, '!begun-elsewhere:example.org', ...chats, ...more])
  step('accepting one leaves a chat with a friend among the direct ones, although this device hasn’t heard of it yet')
}
