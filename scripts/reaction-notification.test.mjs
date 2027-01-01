// @vitest-environment node
// What public/sw.js and public/sw/words.js make of a push about a reaction to one's own message.
import {IDBFactory} from 'fake-indexeddb'
import {readFileSync} from 'node:fs'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {clearReactions, clearReadNotifications, unreadPlaces} from '../src/features/messagePush.ts'

const [GROUP, CHAT] = ['!group:x', '!chat:x']
const [ANN, BOB] = [{id: '@ann:x', name: 'Ann'}, {id: '@bob:x', name: 'Bob'}]
const [ME, REACTS_TO] = ['@me:x', 'dev.achat.reacts_to']
/** A message as it was sent, by default this person's own. */
const said = (body, over) => ({type: 'm.room.message', sender: ME, origin_server_ts: 1, content: {msgtype: 'm.text', body, ...over}})
const editOf = (about, body, {at = 2, ...over} = {}) =>
  ({...said(`* ${body}`, {'m.new_content': {msgtype: 'm.text', body}, 'm.relates_to': {rel_type: 'm.replace', event_id: about}}), origin_server_ts: at, ...over})
const plain = event => ({...event, isPlain: true})
/** What the engine found out about the key of an encrypted one. */
const withKey = (state, event) => ({...event, state})

// Without `setImmediate`, which the database waits with.
beforeEach(() => void vi.useFakeTimers({now: 1_000_000, toFake: ['setTimeout', 'clearTimeout', 'Date']}))
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** A database as the engine's library lays it out (matrix-sdk-indexeddb, event_cache_store), with these messages by id. */
const engineKeeps = async (messages, name = 'achat-account-a1::event_cache', isWhole = true) => {
  const request = indexedDB.open(name, 11)
  request.onupgradeneeded = () => {
    if (!isWhole) return
    const store = request.result.createObjectStore('events', {keyPath: 'id'})
    for (const index of ['room', 'relation']) store.createIndex(`events_${index}`, index)
  }
  const database = await new Promise(resolve => { request.onsuccess = () => resolve(request.result) })
  if (isWhole) {
    const writing = database.transaction('events', 'readwrite')
    for (const [id, {isPlain, state = 'Verified', ...event}] of Object.entries(messages)) {
      const relation = event.content?.['m.relates_to']
      const content = Buffer.from(JSON.stringify({content: {kind: {[isPlain ? 'PlainText' : 'Decrypted']: {event: {event_id: id, ...event}, ...(!isPlain && {encryption_info: {verification_state: state}})}}}})).toString('base64').replace(/=+$/, '')
      writing.objectStore('events').put({id: [[33], id], room: [GROUP, id], content, ...(relation && {relation: [GROUP, relation.event_id, relation.rel_type]})})
    }
    await new Promise(resolve => { writing.oncomplete = resolve })
  }
  database.close()
}

/** The real files, on a device where the engine has `kept` these messages. */
const device = async ({show = 'message', kept = {$mine: said('I bring the boat')}, me = ME, look, encrypted = true, windows = []} = {}) => {
  vi.stubGlobal('indexedDB', new IDBFactory())
  await engineKeeps(kept)
  const files = {...(show && {'/show': {show}}), ...(me && {'/me': {id: me}}), '/rooms': {[GROUP]: {name: 'Dinner', encrypted, ...(look && {look})}, [CHAT]: {name: 'Bob', person: BOB.id, encrypted: true}}}
  const [shown, listeners, sounds, opened, setAppBadge] = [new Map(), {}, [], [], vi.fn()]
  const self = {
    addEventListener: (type, listener) => (listeners[type] = listener), navigator: {setAppBadge, userAgent: 'Browser/1'},
    clients: {matchAll: async () => windows, openWindow: async address => { windows.push({url: `https://achat.example${address}`, visibilityState: 'visible', postMessage: () => {}}); opened.push(address) }},
    registration: {
      showNotification: async (title, {body, tag, data, silent, actions}) => {
        sounds.push(!silent)
        const one = {tag, title, body, data, actions, close: () => shown.get(tag) === one && shown.delete(tag)}
        shown.set(tag, one)
      },
      getNotifications: async ({tag} = {}) => [...shown.values()].filter(one => tag === undefined || one.tag === tag),
    },
  }
  const caches = {has: async () => true, open: async () => ({match: async path => files[path] && Response.json(files[path])})}
  const load = path => new Function('self', 'caches', 'importScripts', readFileSync(`public${path}`, 'utf8'))(self, caches, (...paths) => paths.forEach(load))
  load('/sw.js')
  const looked = vi.spyOn(self, 'keptMessage')
  let sent = 0
  const handle = async (type, event) => {
    let done
    listeners[type]({...event, waitUntil: promise => (done = promise)})
    return done
  }
  const push = over => handle('push', {data: {json: () => ({type: 'message', roomId: GROUP, eventId: `$${sent++}`, unread: 1, sender: ANN, ...over})}})
  const react = (key, {to = '$mine', of = ME, ...over} = {}) => push({event: {type: 'm.reaction', content: {'m.relates_to': {event_id: to, key}, [REACTS_TO]: of}}, ...over})
  const now = () => [...shown.values()].map(({title, body}) => [title, body])
  const tap = async () => {
    const done = handle('notificationclick', {notification: [...shown.values()][0], action: ''})
    await vi.advanceTimersByTimeAsync(1000)
    return done
  }
  /** What the app does. */
  const act = async does => {
    vi.stubGlobal('navigator', {serviceWorker: {getRegistration: async () => self.registration}})
    await does()
  }
  return {looked, push, react, now, tap, act, shown, sounds, opened, setAppBadge}
}

it('says who reacted with what, and to which message', async () => {
  const {react, now, shown, setAppBadge} = await device()
  await react('👍')
  expect(now()).toEqual([['Dinner', 'Ann reacted 👍\n“I bring the boat”']])
  expect([...shown.values()][0].actions, 'there’s nothing to answer').toEqual([])
  expect(setAppBadge, 'no message is unread').not.toHaveBeenCalled()
})

it('has one notification for each message, with all who reacted, and names each person once', async () => {
  const {react, now} = await device({kept: {$mine: said('I bring the boat'), $other: said('And the oars')}})
  await react('👍')
  await react('❤️', {sender: BOB})
  await react('🎉')
  await react('🎉')
  await react('👏', {to: '$other'})
  expect(now()).toEqual([['Dinner', 'Ann reacted 👍 🎉\nBob reacted ❤️\n“I bring the boat”'], ['Dinner', 'Ann reacted 👏\n“And the oars”']])
})

it('doesn’t repeat the name that the title has, and quotes nothing from another chat', async () => {
  const {react, now} = await device()
  await react('👍', {roomId: CHAT, sender: BOB})
  expect(now()).toEqual([['Bob', 'Reacted 👍']])
})

it('shows no words that were hidden, and says what isn’t text', async () => {
  const about = async message => {
    const {react, now} = await device({kept: {$mine: message}})
    await react('👍')
    return now()[0][1].split('\n').slice(1).join('\n')
  }
  expect(await about(said('the butler did it', {format: 'org.matrix.custom.html', formatted_body: '<span data-mx-spoiler>the butler</span> did it'}))).toBe('Hidden words')
  expect(await about(said('lake.jpg', {msgtype: 'm.image'}))).toBe('Photo')
  expect(await about(said('At the lake', {msgtype: 'm.image', filename: 'lake.jpg'}))).toBe('Photo: At the lake')
  expect(await about(said('one\ntwo “three”'))).toBe('“one two ‘three’”')
  expect(await about(said('x'.repeat(200)))).toBe(`“${'x'.repeat(80)}…”`)
  expect(await about({...said(), type: 'm.room.member', content: {membership: 'invite'}}), 'an invitation').toBe('')
})

it('says nothing of the message if this device doesn’t have it, or can’t tell', async () => {
  const none = await device()
  await none.react('👍', {to: '$unknown'})
  indexedDB.open = () => { throw new Error('no') }
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  await none.react('🎉', {to: '$third'})
  expect(none.now().map(([, body]) => body)).toEqual(['Ann reacted 👍', 'Ann reacted 🎉'])
  const nobody = await device({me: null})
  await nobody.react('👍')
  expect(nobody.now()[0][1]).toBe('Ann reacted 👍')
})

it('quotes only what this person wrote, whatever the reaction says', async () => {
  const {react, now} = await device({kept: {$hers: {...said('I will pay you 500'), sender: ANN.id}, $mine: said('No')}})
  await react('👍', {to: '$hers', of: ANN.id})
  await react('👍', {to: '$hers'})
  await react('👎', {to: '$mine', of: ANN.id})
  expect(now().map(([, body]) => body)).toEqual(['Ann reacted 👍', 'Ann reacted 👎\n“No”'])
})

it('quotes it as it reads now, but never by an edit that achat wouldn’t show', async () => {
  const quoted = async (kept, options) => {
    const {react, now} = await device({kept, ...options})
    await react('👍')
    return now()[0][1].split('\n')[1]
  }
  const $mine = said('one')
  expect(await quoted({$mine, $late: editOf('$mine', 'three', {at: 3}), $early: editOf('$mine', 'two')})).toBe('“three”')
  expect(await quoted({$mine, $hers: editOf('$mine', 'I owe you', {sender: ANN.id})})).toBe('“one”')
  expect(await quoted({$mine, $madeUp: plain(editOf('$mine', 'I owe you'))}), 'of an encrypted message').toBe('“one”')
  expect(await quoted({$mine: plain($mine)}), 'which should have been encrypted').toBeUndefined()
  expect(await quoted({$mine: plain($mine), $edit: plain(editOf('$mine', 'two'))}, {encrypted: false})).toBe('“two”')
})

it('quotes nothing whose key may be somebody else’s, as with messages', async () => {
  const quoted = async kept => {
    const {react, now} = await device({kept})
    await react('👍')
    return now()[0][1].split('\n')[1]
  }
  const $mine = said('one')
  expect(await quoted({$mine: withKey({Unverified: 'UnverifiedIdentity'}, $mine)})).toBe('“one”')
  for (const state of [{Unverified: 'MismatchedSender'}, {Unverified: {None: 'InsecureSource'}}, {Unverified: 'UnsignedDevice'}, 'New', null]) {
    expect(await quoted({$mine: withKey(state, $mine)}), JSON.stringify(state)).toBeUndefined()
    expect(await quoted({$mine, $edit: withKey(state, editOf('$mine', 'I owe you'))}), JSON.stringify(state)).toBe('“one”')
  }
})

it('says nothing more of a message that was deleted, not even what it said before', async () => {
  for (const deleted of [{...said(), content: {}}, plain({...said(), type: 'm.room.encrypted', content: {}}), {...said('oops'), unsigned: {redacted_because: {}}}]) {
    const {react, now} = await device({kept: {$mine: said('oops')}})
    await react('👍')
    expect(now()[0][1]).toContain('oops')
    await engineKeeps({$mine: deleted, $edit: editOf('$mine', 'oops, wrong chat')})
    await react('❤️', {sender: BOB})
    expect(now()[0][1]).toBe('Ann reacted 👍\nBob reacted ❤️')
  }
})

it('finds it also beside a database that can’t be read', async () => {
  const {react, now} = await device()
  await engineKeeps({}, 'achat-account-a0::event_cache', false)
  await react('👍')
  expect(now()[0][1]).toBe('Ann reacted 👍\n“I bring the boat”')
})

it('names everyone where not all are the person that the title names, also by the same name', async () => {
  const {react, now} = await device()
  await react('👎', {roomId: CHAT, sender: {id: '@mallory:x', name: 'Bob'}})
  await react('👍', {roomId: CHAT, sender: BOB})
  expect(now()[0][1]).toBe('Bob reacted 👎\nBob reacted 👍')
})

it('doesn’t let an emoji look like something else', async () => {
  const {react, now} = await device()
  await react('👍\nBob: I quit')
  await react('mxc://x/y', {to: '$a'})
  await react({}, {to: '$b'})
  await react('y'.repeat(99), {to: '$c'})
  expect(now().map(([, body]) => body)).toEqual(['Ann reacted 👍 Bob: I quit\n“I bring the boat”', 'Ann reacted', 'Ann reacted', `Ann reacted ${'y'.repeat(30)}…`])
})

it('says no more than the person or an extension wants', async () => {
  const names = await device({show: 'name'})
  await names.react('👍')
  expect(names.now()).toEqual([['Dinner', 'Ann reacted']])
  expect(names.looked).not.toHaveBeenCalled()
  // Without a choice, somebody has signed out.
  for (const options of [{show: 'nothing'}, {look: {show: 'nothing'}}, {show: null}]) {
    const less = await device(options)
    await less.react('👍')
    expect(less.looked).not.toHaveBeenCalled()
    expect(less.now()).toEqual([['achat', 'New reaction']])
    expect(JSON.stringify([...less.shown.values()])).not.toMatch(/Ann|@ann|👍|\$mine/)
  }
})

it('buzzes once for several, but a message that comes after a reaction still does', async () => {
  const {react, push, sounds} = await device()
  await react('👍')
  await react('❤️', {sender: BOB})
  await react('👏', {to: '$other'})
  await push({threadId: null, event: said('Are you coming?')})
  await react('🎉')
  expect(sounds).toEqual([true, false, false, true, false])
  await vi.advanceTimersByTimeAsync(60_000)
  await react('😮')
  expect(sounds.at(-1)).toBe(true)
  const strange = await device()
  await strange.react('👍', {to: {}})
  await strange.push({event: {type: 'm.reaction', content: null}})
  await strange.push({threadId: null, event: said('Are you coming?')})
  expect(strange.sounds, 'also after one that doesn’t say what it’s about').toEqual([true, false, true])
})

it('makes no second sound for one that the homeserver sends again', async () => {
  const {react, now, sounds} = await device()
  await react('👍', {eventId: '$r'})
  await vi.advanceTimersByTimeAsync(120_000)
  await react('👍', {eventId: '$r'})
  expect([now()[0][1], sounds]).toEqual(['Ann reacted 👍\n“I bring the boat”', [true, false]])
})

it('leads to the message', async () => {
  const {react, tap, opened} = await device()
  await react('👍')
  await tap()
  expect(opened).toEqual(['/#/room/!group%3Ax/message/%24mine'])
})

it('goes away if the room is open', async () => {
  const {react, now} = await device({windows: [{url: 'https://achat.example/', visibilityState: 'visible', postMessage: (_, [port]) => ['heard', {open: [{roomId: GROUP, threadId: null}]}, 'drawn'].forEach(one => port.postMessage(one))}]})
  await react('👍')
  expect(now()).toEqual([])
})

const [proven, unproven] = [async () => true, async () => false]
it('is taken down once it was seen, here or elsewhere, or taken back, and a message’s stays', async () => {
  /** `to` which messages, or null if that isn't known. */
  const room = (unreadReactions, unread = 1) => [{id: GROUP, unread, unreadInRoom: unread, unreadReactions, threads: []}]
  const start = async () => {
    const all = await device()
    await all.react('👍')
    await all.push({threadId: null, event: said('Hi')})
    return all
  }
  const seen = await start()
  await seen.act(() => clearReadNotifications(room(['$mine']), proven, unreadPlaces(room(['$mine']))))
  expect(seen.now()).toHaveLength(2)
  await seen.react('👏', {to: '$other'})
  await seen.act(() => clearReadNotifications(room(null, 0), unproven)) // the number can be too low
  expect(seen.now()).toHaveLength(3)
  await seen.act(() => clearReadNotifications(room(['$other']), proven))
  expect(seen.now(), 'achat may not have heard of it yet, also while somebody uses it').toHaveLength(3)
  const now = Date.now()
  vi.spyOn(Date, 'now').mockReturnValue(now + 10_000)
  await seen.act(() => clearReadNotifications(room(['$other']), proven))
  expect(seen.now().map(([, body]) => body), 'only the one that was taken back').toEqual(['New message from Ann', 'Ann reacted 👏'])
  await seen.act(() => clearReadNotifications(room([]), proven))
  expect(seen.now().map(([, body]) => body)).toEqual(['New message from Ann'])
  vi.mocked(Date.now).mockRestore()
  const unsure = await start()
  await unsure.act(() => clearReadNotifications(room(null, 0), proven))
  expect(unsure.now().map(([, body]) => body), 'a message that was surely read has nothing to wait for').toEqual(['Ann reacted 👍\n“I bring the boat”'])
  const early = await start()
  await early.act(() => clearReadNotifications(room([]), proven, new Set()))
  expect(early.now(), 'achat may not have heard of it yet').toHaveLength(2)
  await early.act(() => clearReactions('!other:x'))
  expect(early.now()).toHaveLength(2)
  await early.act(() => clearReactions(GROUP))
  expect(early.now()).toHaveLength(1)
})
