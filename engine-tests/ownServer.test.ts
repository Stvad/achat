// Invitations from a server that she named are accepted by themselves, except message requests. Bob stands in for the bot of a bridge. All here are on one server, the
// one of Alice's account. So what a sync brings of his invitations is changed on the way to achat: they come from another server, but for some of them.
// What's in Settings is in src/features/acceptInvitations.test.tsx.
import {expect, it} from 'vitest'
import {type Achat, people, soon} from './achat.ts'
import {goByOwnServers, withSyncs} from './fromElsewhere.ts'

const BRIDGE = 'bridge.example.org'
/** As mautrix's bridges write it. Only a request has the mark. */
const says = (isRequest: boolean) => ({type: 'm.bridge', state_key: 'fi.mau.meta://facebook/7', content: {
  bridgebot: '@bot:localhost', protocol: {id: 'facebook', displayname: 'Facebook Messenger'}, channel: {id: '7', ...(isRequest && {'com.beeper.message_request': true})},
}})

const setUp = async () => {
  const all = await people()
  const {alice, bob} = all
  const [me, him] = [alice.getUserId()!, bob.getUserId()!]
  const invite = async (name: string, {bridge = says(false), ...options}: {bridge?: object | null; [option: string]: unknown} = {}) =>
    (await bob.createRoom({name, invite: [me], initial_state: bridge ? [bridge] : [], ...options} as never)).room_id
  const chatOf = (name: string) => invite(name, {is_direct: true, preset: 'trusted_private_chat'})
  const many = (count: number, name: string, how = chatOf) => Promise.all(Array.from({length: count}, (_, i) => how(`${name} ${i + 1}`)))
  const joined = async () => (await alice.getJoinedRooms()).joined_rooms
  const areIn = (ids: readonly string[]) => soon(async () => expect(await joined()).toEqual(expect.arrayContaining([...ids])))
  /** Straight from the server, because a client can know an older list. */
  const lists = async () => (await alice.getAccountDataFromServer('m.direct' as never).catch(() => null) ?? {}) as Record<string, string[]>
  const areDirect = (ids: readonly string[]) => soon(async () => expect(Object.values(await lists()).flat()).toEqual(expect.arrayContaining([...ids])))
  /** Those that are really from Bob. */
  const own = new Set<string>()
  const fromBridge = withSyncs(({rooms = {}}) => Object.entries(rooms).forEach(([id, {invite_state: events = []}]) => events
    .filter(({type, state_key: who}) => type === 'm.room.member' && who === me && !own.has(id)).forEach(event => { event.sender = `@bot:${BRIDGE}` })))
  /** As the app does it from its start. */
  const start = async (device: {phone: typeof all.phone; open: typeof all.open} = all) => {
    device.phone.network.between = fromBridge
    const achat = await device.open()
    goByOwnServers(achat.chat)
    return achat
  }
  const waiting = ({chat}: Achat) => chat.rooms().filter(({invited}) => invited).map(({name}) => name).toSorted()
  return {...all, me, him, invite, chatOf, many, joined, areIn, areDirect, lists, own, fromBridge, start, waiting}
}

it('accepts all that wait from a server once she names it, one after the other, but no requests, strangers or what she declined', async () => {
  const {alice, phone, invite, many, joined, areIn, areDirect, lists, own, fromBridge, start, waiting, bob, me} = await setUp()
  const [chats, groups, declined] = await Promise.all([many(6, 'Friend'), many(3, 'Group', name => invite(name)), invite('Not for me'),
    invite('A stranger', {bridge: says(true), is_direct: true}), invite('Who knows', {bridge: null}), invite('The bridge', {bridge: null, creation_content: {type: 'm.space'}})])
  own.add(await invite('From elsewhere'))
  await bob.sendTextMessage(chats[0]!, 'from before')
  const asking = ['A stranger', 'From elsewhere', 'Who knows']
  const achat = await start()
  const {chat} = achat
  await soon(() => expect(waiting(achat)).toHaveLength(6 + 3 + 1 + asking.length))

  await expect(chat.invitations.addServer('my bridge')).rejects.toThrow(/isn’t the name of a server/)
  await expect(chat.invitations.addServer('localhost')).rejects.toThrow('localhost is the server of your own account.')
  await chat.invitations.addServer('Example.org')
  expect(chat.invitations.servers()).toEqual(['example.org'])
  await chat.joining.leave(declined) // noted as a no, because there's a server
  await soon(async () => expect(await alice.getAccountDataFromServer('dev.achat.left_rooms' as never)).toMatchObject({rooms: [declined]}))
  expect(await joined(), 'nothing from another server is accepted').toHaveLength(1)

  let [now, most] = [0, 0]
  const joins: string[] = []
  const receipts: string[] = []
  phone.network.between = async (request, send) => {
    const {pathname} = new URL(request.url)
    if (/\/(receipt|read_markers)/.test(pathname)) receipts.push(pathname)
    if (!pathname.includes('/join/')) return fromBridge(request, send)
    joins.push(pathname)
    if (joins.length === 4) return Response.json({errcode: 'M_LIMIT_EXCEEDED', error: 'Too Many Requests', retry_after_ms: 1500}, {status: 429})
    most = Math.max(most, ++now)
    return send(request).finally(() => now--)
  }
  await chat.invitations.addServer(BRIDGE)
  await areIn([...chats, ...groups])
  await soon(() => expect(waiting(achat)).toEqual(asking))
  await soon(() => expect(chat.spaces.invitations().map(({name}) => name)).toEqual(['The bridge']))
  expect(joins, 'each is asked for once, and the refused one again').toHaveLength(6 + 3 + 1)
  expect(most, 'one after the other').toBe(1)
  expect(receipts, 'nothing counts as read').toEqual([])
  await areDirect(chats)
  expect(Object.values(await lists()).flat().filter(id => groups.includes(id)), 'groups are groups').toEqual([])
  await soon(() => expect(chat.rooms().filter(({direct, invited}) => direct && !invited).map(({name}) => name).toSorted()).toEqual(chats.map((_, i) => `Friend ${i + 1}`)))

  await bob.invite(declined, me)
  const later = await invite('Later')
  await areIn([later])
  await soon(() => expect(waiting(achat)).toEqual(['A stranger', 'From elsewhere', 'Not for me', 'Who knows']))

  await chat.invitations.removeServer(BRIDGE)
  await invite('One more')
  await soon(() => expect(waiting(achat)).toContain('One more'))
  await areIn([later]) // and whoever is through with that has looked at the others
  expect(await joined()).toHaveLength(1 + 6 + 3 + 1)
})

it('keeps a chat direct when achat ends in the middle of accepting it, on two devices at once, and beside what it hasn’t heard of', async () => {
  const {alice, him, phone, another, chatOf, many, areIn, areDirect, lists, fromBridge, start, waiting} = await setUp()
  let achat = await start()
  await achat.chat.invitations.addServer(BRIDGE)
  const begun = Promise.withResolvers<void>()
  phone.network.between = (request, send) => {
    if (request.method !== 'PUT' || !request.url.endsWith('/account_data/m.direct')) return fromBridge(request, send)
    begun.resolve()
    return new Promise(() => {}) // it never arrives
  }
  const cut = await chatOf('Cut off')
  await areIn([cut])
  await begun.promise
  expect(Object.values(await lists()).flat()).not.toContain(cut)
  achat.cutOff()
  achat = await start()
  await areDirect([cut])

  const other = await start(another())
  await soon(() => expect(other.chat.invitations.servers()).toEqual([BRIDGE]))
  await Promise.all([achat, other].map(({untilItHas}) => untilItHas(cut)))
  const more = await many(6, 'Colleague')
  await areIn(more)
  await areDirect([cut, ...more])
  for (const each of [achat, other]) await soon(() => expect([waiting(each), more.filter(id => each.chat.room(id)?.direct).length]).toEqual([[], more.length]))
  other.cutOff()

  await achat.chat.invitations.removeServer(BRIDGE)
  const byHand = await chatOf('By hand')
  await soon(() => expect(waiting(achat)).toEqual(['By hand']))
  const heard = Promise.withResolvers<void>()
  phone.network.between = async (request, send) => {
    const answer = await fromBridge(request, send)
    if (request.url.includes('/sync?')) await heard.promise
    return answer
  }
  await alice.setAccountData('m.direct' as never, {...await lists(), '@friend:example.org': ['!begun-elsewhere:example.org']} as never)
  await achat.chat.joining.join({address: byHand, via: []})
  await areIn([byHand])
  heard.resolve()
  await areDirect([byHand, '!begun-elsewhere:example.org', cut, ...more])
  expect((await lists())['@friend:example.org'], him).toEqual(['!begun-elsewhere:example.org'])
})
