// Chats of two that a bridge brings from elsewhere become direct chats, once it has filled them with old messages. Local accounts stand in for the bridge's bot, for
// people elsewhere, and for the second account that a bridge has for Alice. achat takes them for accounts on another server.
import {expect, it, onTestFinished} from 'vitest'
import {people, soon} from './achat.ts'
import {bridgeSays, goByOwnServers, renaming} from './fromElsewhere.ts'
import {hold} from './network.ts'
import {directChats, PASSWORD} from './shared.ts'

const SERVER = 'bridge.example.org'
const [MINUTE_MS, DAY_MS] = [60_000, 24 * 3_600_000]
/** Of the old messages that a bridge fills a chat with. */
const OLD = 4

const setUp = async () => {
  const all = await people()
  const {alice, homeserver, me, phone, open} = all
  const aliceId = alice.getUserId()!
  const on = (token: string) => async <T = Record<string, never>>(method: string, path: string, body?: object): Promise<T | null> => {
    const response = await fetch(`${homeserver}/_matrix/client/v3/${path}`, {method, headers: token ? {Authorization: `Bearer ${token}`} : {}, ...(body && {body: JSON.stringify(body)})})
    const answer = await response.json() as T
    if (!response.ok && response.status !== 404) throw new Error(`${method} ${path}: ${JSON.stringify(answer)}`)
    return response.ok ? answer : null
  }
  const renamed: [string, string][] = []
  const account = async (name: string, called: string) => {
    const username = `${name}-of-${me}`
    const {user_id: id, access_token: token} = (await on('')<{user_id: string; access_token: string}>('POST', 'register', {username, password: PASSWORD, auth: {type: 'm.login.dummy'}}))!
    renamed.push([id, `@${username}:${SERVER}`])
    const ask = on(token)
    await ask('PUT', `profile/${encodeURIComponent(id)}/displayname`, {displayname: called})
    return {id, shown: `@${username}:${SERVER}`, ask, say: (roomId: string, body: string, at?: number) => ask('PUT', `rooms/${encodeURIComponent(roomId)}/send/m.room.message/${crypto.randomUUID()}${at ? `?ts=${at}` : ''}`, {msgtype: 'm.text', body})}
  }
  type Account = Awaited<ReturnType<typeof account>>
  const [bot, own, fay, max, rita, uma] = await Promise.all([
    account('bot', 'Messenger bridge bot'), account('own', 'Alice (Messenger)'), account('fay', 'Fay'), account('max', 'Max'), account('rita', 'Rita'), account('uma', 'Uma'),
  ])
  const asElsewhere = renaming(renamed)
  phone.network.between = asElsewhere
  /** As mautrix's bridges set one up. */
  const bridged = async (friends: readonly Account[], {isRequest = false, isLater = false, ...options}: {isRequest?: boolean; isLater?: boolean; name?: string} = {}) => {
    const {room_id: roomId} = (await bot.ask<{room_id: string}>('POST', 'createRoom', {
      preset: 'private_chat', invite: [...(isLater ? [] : [aliceId]), own.id, ...friends.map(({id}) => id)], ...options,
      initial_state: [
        bridgeSays({bot: bot.id, isRequest, isOfTwo: friends.length === 1}),
        {type: 'io.element.functional_members', state_key: '', content: {service_members: [bot.id, own.id]}},
      ],
    }))!
    await Promise.all([own, ...friends].map(({ask}) => ask('POST', `join/${encodeURIComponent(roomId)}`, {})))
    return roomId
  }
  const mine = on(alice.getAccessToken()!)
  const joined = async () => (await mine<{joined_rooms: string[]}>('GET', 'joined_rooms'))!.joined_rooms
  type Rule = {rule_id: string; actions: unknown[]; enabled: boolean; conditions?: {value?: string}[]}
  const rules = async () => (await mine<{global: Record<'room' | 'override', Rule[]>}>('GET', 'pushrules/'))!.global
  /** As the app does it from its start. */
  const start = async () => {
    const achat = await open()
    const {chat} = achat
    goByOwnServers(chat)
    /** Once achat itself has noticed that it's connected. From then on it waits a moment, until the list of rooms has what came meanwhile. */
    const connected = new Promise<void>(resolve => {
      const stop = chat.subscribe(() => {
        if (!chat.live()) return
        stop()
        resolve()
      })
    })
    /** The rooms from the top of the list, invitations left out. */
    const inOrder = () => chat.rooms().filter(({invited}) => !invited).toSorted((a, b) => b.lastActivity - a.lastActivity).map(({name}) => name)
    return {...achat, connected, inOrder, isIn: (...ids: string[]) => soon(async () => expect(await joined()).toEqual(expect.arrayContaining(ids)))}
  }
  return {
    ...all, aliceId, own, fay, max, rita, uma, bot, bridged, mine, joined, rules, start, asElsewhere,
    direct: () => directChats(alice),
    modeOf: async (roomId: string) => {
      const {room, override} = await rules()
      const isIts = ({rule_id: id}: Rule) => id === roomId
      return override.some(isIts) ? 'mute' : room.find(isIts)?.actions.includes('notify') ? 'all' : room.some(isIts) ? 'mentions' : null
    },
    isDone: async (roomId: string) => (await mine(`GET`, `user/${encodeURIComponent(aliceId)}/rooms/${encodeURIComponent(roomId)}/account_data/dev.achat.bridged_chat`)) !== null,
  }
}

it('makes a chat of two direct and has it notify once nothing came for a while, also while achat was closed, unless she chose something for it', async () => {
  const {phone, own, fay, max, rita, uma, bridged, mine, rules, start, direct, modeOf, isDone, joined} = await setUp()
  // Groups notify only for mentions.
  for (const rule of ['.m.rule.message', '.m.rule.encrypted']) await mine('PUT', `pushrules/global/underride/${rule}/actions`, {actions: []})
  const [withFay, withMax, request, group] = await Promise.all([bridged([fay]), bridged([max]), bridged([rita], {isRequest: true}), bridged([fay, max, uma], {name: 'Hiking'})])
  let achat = await start()
  await achat.chat.invitations.addServer(SERVER)
  await achat.isIn(withFay, withMax, group)
  await soon(() => expect(achat.chat.rooms().filter(({invited}) => invited).map(({id}) => id)).toEqual([request]))
  await achat.chat.joining.join({address: request, via: []})

  const old = Date.now() - 30 * DAY_MS
  await Promise.all(([[fay, withFay], [max, withMax]] as const).map(async ([who, roomId]) => {
    for (let i = 1; i <= OLD; i++) await who.say(roomId, `from before ${i}`, old + i * MINUTE_MS)
  }))
  const quiet = {preview: expect.stringContaining(`from before ${OLD}`), quietNews: true, unread: 0, direct: false}
  await soon(() => expect([withFay, withMax].map(id => achat.chat.room(id))).toMatchObject([quiet, quiet]))
  const looked = () => Object.keys(phone.localStorage).filter(key => key.startsWith('achat.calm ')).map(key => phone.localStorage.getItem(key)!).join()
  await achat.connected
  phone.putClockOn(MINUTE_MS / 2)
  await uma.say(group, 'who brings the map?') // it looks when there's anything new
  await soon(() => expect([withFay, withMax].filter(id => looked().includes(id))).toHaveLength(2))
  expect([Object.values(await direct()).flat(), await modeOf(withFay)], 'it stays quiet while the bridge fills it').toEqual([[], null])

  await mine('PUT', `pushrules/global/room/${encodeURIComponent(withMax)}`, {actions: []})
  await achat.stop()
  phone.putClockOn(11 * MINUTE_MS)
  achat = await start()
  await achat.connected
  phone.putClockOn(MINUTE_MS / 2)
  await uma.say(group, 'and the tea?')
  await soon(async () => expect(await Promise.all([withFay, withMax].map(isDone))).toEqual([true, true]))
  const silent = (await rules()).override.filter(({conditions = []}) => conditions.some(({value}) => value === own.id))
  expect(silent.map(({actions, enabled}) => [actions, enabled]), 'what she writes elsewhere makes no sound').toEqual([[[], true], [[], true]])
  const lists = await direct()
  expect([lists[fay.id], lists[max.id]]).toEqual([[withFay], [withMax]])
  expect(Object.values(lists).flat().filter(id => [group, request].includes(id)), 'neither the group nor the request').toEqual([])
  expect(await Promise.all([withFay, withMax, group, request].map(modeOf))).toEqual(['all', 'mentions', null, null])

  const {chat} = achat
  await soon(() => expect(chat.rooms().filter(room => room.direct).map(({name}) => name).toSorted()).toEqual(['Fay', 'Max']))
  await fay.say(withFay, 'Are you coming?')
  await soon(() => expect(chat.room(withFay)).toMatchObject({preview: expect.stringContaining('Are you coming?'), notify: 'all', unread: 1}))
  await own.say(withFay, 'Yes, at eight')
  await soon(() => expect(chat.room(withFay)).toMatchObject({preview: expect.stringContaining('Yes, at eight'), unread: 1}))

  await chat.marks.notify(withFay, 'none')
  await soon(async () => expect(await modeOf(withFay)).toBe('mute'))
  await chat.marks.notify(withFay, 'on')
  await soon(async () => expect(await modeOf(withFay)).toBe('all'))

  const before = await joined()
  expect(await chat.joining.direct(fay.shown), 'although the bridge’s helpers are in it').toBe(withFay)
  expect((await joined()).toSorted()).toEqual(before.toSorted())
})

it('has a chat that was full before she joined go by its last message, but another room by her joining, also right after a start', async () => {
  const {bob, aliceId, uma, fay, bot, bridged, mine, start, phone, asElsewhere} = await setUp()
  const group = await bridged([fay, uma], {name: 'Hiking'})
  let achat = await start()
  await achat.chat.invitations.addServer(SERVER)
  await achat.isIn(group)
  const late = await bridged([uma], {isLater: true})
  await uma.say(late, 'from last month')
  const {room_id: club} = await bob.createRoom({name: 'Chess club'})
  await bob.sendTextMessage(club, 'from the founders')
  await uma.say(group, 'who brings the map?') // so that this is newer than both, but not than joining them
  await bot.ask('POST', `rooms/${encodeURIComponent(late)}/invite`, {user_id: aliceId})
  await achat.isIn(late)
  await bob.invite(club, aliceId)
  await mine('POST', `join/${encodeURIComponent(club)}`, {})
  const places = () => achat.inOrder().filter(name => ['Chess club', 'Hiking', 'Uma'].includes(name))
  await soon(() => expect([places(), achat.chat.room(late)!.preview]).toEqual([['Chess club', 'Hiking', 'Uma'], expect.stringContaining('from last month')]))
  expect(achat.chat.room(club)!.preview).not.toContain('from the founders')

  await achat.stop()
  // Which bridges are her own is known only after the list was there, as with a slow connection.
  const letBridgesGo = hold(phone, ({url}) => url.includes('/account_data/dev.achat.invitations'), {rule: asElsewhere})
  achat = await start()
  // Every order of the two since the start, because looking from here is often too late.
  const orders = new Set<string>()
  const note = () => {
    const [hiking, umas] = [group, late].map(id => achat.chat.room(id))
    // The engine can list a room before it knows its newest event.
    if (hiking?.preview.includes('who brings the map?') && umas) orders.add(umas.lastActivity > hiking.lastActivity ? 'Uma' : 'Hiking')
  }
  onTestFinished(achat.chat.subscribe(note))
  await soon(() => {
    note()
    expect(orders.size).toBeGreaterThan(0)
  })
  letBridgesGo()
  await soon(() => expect([places(), achat.chat.room(late)!.preview]).toEqual([['Chess club', 'Hiking', 'Uma'], expect.stringContaining('from last month')]))
  note() // what's there can be seen a moment before anybody is told
  expect([...orders], 'what’s above').toEqual(['Hiking'])
})
