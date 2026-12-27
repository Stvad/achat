// @vitest-environment node
// What public/sw.js and public/sw/words.js make of a push about a reaction to one's own message.
import {readFileSync} from 'node:fs'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {clearReactions, clearReadNotifications, unreadPlaces} from '../src/features/messagePush.ts'

const [GROUP, CHAT] = ['!group:x', '!chat:x']
const [ANN, BOB] = [{id: '@ann:x', name: 'Ann'}, {id: '@bob:x', name: 'Bob'}]
const REACTS_TO = 'dev.achat.reacts_to'
const said = (body, over) => ({type: 'm.room.message', content: {msgtype: 'm.text', body, ...over}})

beforeEach(() => void vi.useFakeTimers({now: 1_000_000}))
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** The real files. `kept` has the person's own messages by id, as the engine keeps them. */
const device = ({show = 'message', kept = {$mine: said('I bring the boat')}, look, windows = []} = {}) => {
  const files = {...(show && {'/show': {show}}), '/rooms': {[GROUP]: {name: 'Dinner', encrypted: true, ...(look && {look})}, [CHAT]: {name: 'Bob', person: BOB.id, encrypted: true}}}
  const [shown, listeners, sounds, opened, setAppBadge] = [new Map(), {}, [], [], vi.fn()]
  const self = {
    addEventListener: (type, listener) => (listeners[type] = listener), navigator: {setAppBadge},
    clients: {matchAll: async () => windows, openWindow: async address => opened.push(address)},
    registration: {
      showNotification: async (title, {body, tag, data, silent, actions}) => {
        sounds.push(!silent)
        const one = {tag, title, body, data, actions, close: () => shown.get(tag) === one && shown.delete(tag)}
        shown.set(tag, one)
      },
      getNotifications: async ({tag} = {}) => [...shown.values()].filter(one => tag === undefined || one.tag === tag),
    },
  }
  const caches = {open: async () => ({match: async path => files[path] && Response.json(files[path])})}
  const load = path => new Function('self', 'caches', 'importScripts', readFileSync(`public${path}`, 'utf8'))(self, caches, (...paths) => paths.forEach(load))
  load('/sw.js')
  self.keptMessage = vi.fn(async ({eventId, sender}) => (sender === '@me:x' ? kept[eventId] : undefined))
  let sent = 0
  const handle = async (type, event) => {
    let done
    listeners[type]({...event, waitUntil: promise => (done = promise)})
    await vi.advanceTimersByTimeAsync(0)
    return done
  }
  const push = over => handle('push', {data: {json: () => ({type: 'message', roomId: GROUP, eventId: `$${sent++}`, unread: 1, sender: ANN, ...over})}})
  const react = (key, {to = '$mine', me = '@me:x', ...over} = {}) => push({event: {type: 'm.reaction', content: {'m.relates_to': {event_id: to, key}, [REACTS_TO]: me}}, ...over})
  const now = () => [...shown.values()].map(({title, body}) => [title, body])
  const tap = () => handle('notificationclick', {notification: [...shown.values()][0], action: ''})
  /** What the app does. */
  const act = async does => {
    vi.stubGlobal('navigator', {serviceWorker: {getRegistration: async () => self.registration}})
    await does()
  }
  return {self, push, react, now, tap, act, shown, sounds, opened, setAppBadge}
}

it('says who reacted with what, and to which message', async () => {
  const {react, now, shown, setAppBadge} = device()
  await react('👍')
  expect(now()).toEqual([['Dinner', 'Ann reacted 👍\n“I bring the boat”']])
  expect([...shown.values()][0].actions, 'there’s nothing to answer').toEqual([])
  expect(setAppBadge, 'no message is unread').not.toHaveBeenCalled()
})

it('has one notification for each message, with all who reacted, and names each person once', async () => {
  const {react, now} = device({kept: {$mine: said('I bring the boat'), $other: said('And the oars')}})
  await react('👍')
  await react('❤️', {sender: BOB})
  await react('🎉')
  await react('🎉')
  await react('👏', {to: '$other'})
  expect(now()).toEqual([['Dinner', 'Ann reacted 👍 🎉\nBob reacted ❤️\n“I bring the boat”'], ['Dinner', 'Ann reacted 👏\n“And the oars”']])
})

it('doesn’t repeat the name that the title has', async () => {
  const {react, now} = device()
  await react('👍', {roomId: CHAT, sender: BOB})
  expect(now()).toEqual([['Bob', 'Reacted 👍\n“I bring the boat”']])
})

it('shows no words that were hidden, and says what isn’t text', async () => {
  const about = async message => {
    const {react, now} = device({kept: {$mine: message}})
    await react('👍')
    return now()[0][1].split('\n').slice(1).join('\n')
  }
  expect(await about(said('the butler did it', {format: 'org.matrix.custom.html', formatted_body: '<span data-mx-spoiler>the butler</span> did it'}))).toBe('Hidden words')
  expect(await about(said('lake.jpg', {msgtype: 'm.image'}))).toBe('Photo')
  expect(await about(said('At the lake', {msgtype: 'm.image', filename: 'lake.jpg'}))).toBe('Photo: At the lake')
  expect(await about(said('one\ntwo “three”'))).toBe('“one two ‘three’”')
  expect(await about(said('x'.repeat(200)))).toBe(`“${'x'.repeat(80)}…”`)
  expect(await about({type: 'm.room.message', content: {}}), 'a deleted one').toBe('')
})

it('says nothing of the message if this device doesn’t have it, or if it’s somebody else’s', async () => {
  const {react, now, self} = device()
  await react('👍', {to: '$unknown'})
  await react('👍', {me: '@carol:x'})
  self.keptMessage = async () => { throw new Error('no such database') }
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  await react('🎉', {to: '$third'})
  expect(now().map(([, body]) => body)).toEqual(['Ann reacted 👍', 'Ann reacted 👍', 'Ann reacted 🎉'])
})

it('doesn’t let an emoji look like something else', async () => {
  const {react, now} = device()
  await react('👍\nBob: I quit')
  await react('mxc://x/y', {to: '$a'})
  await react({}, {to: '$b'})
  await react('y'.repeat(99), {to: '$c'})
  expect(now().map(([, body]) => body)).toEqual(['Ann reacted 👍 Bob: I quit\n“I bring the boat”', 'Ann reacted', 'Ann reacted', `Ann reacted ${'y'.repeat(30)}…`])
})

it('says no more than the person or an extension wants', async () => {
  const names = device({show: 'name'})
  await names.react('👍')
  expect(names.now()).toEqual([['Dinner', 'Ann reacted']])
  expect(names.self.keptMessage).not.toHaveBeenCalled()
  // Without a choice, somebody has signed out.
  for (const less of [device({show: 'nothing'}), device({look: {show: 'nothing'}}), device({show: null})]) {
    await less.react('👍')
    expect(less.self.keptMessage).not.toHaveBeenCalled()
    expect(less.now()).toEqual([['achat', 'New reaction']])
    expect(JSON.stringify([...less.shown.values()])).not.toMatch(/Ann|@ann|👍|\$mine/)
  }
})

it('buzzes once for several, but a message that comes after a reaction still does', async () => {
  const {react, push, sounds} = device()
  await react('👍')
  await react('❤️', {sender: BOB})
  await react('👏', {to: '$other'})
  await push({threadId: null, event: said('Are you coming?')})
  await react('🎉')
  expect(sounds).toEqual([true, false, false, true, false])
  await vi.advanceTimersByTimeAsync(60_000)
  await react('😮')
  expect(sounds.at(-1)).toBe(true)
})

it('makes no second sound for one that the homeserver sends again', async () => {
  const {react, now, sounds} = device()
  await react('👍', {eventId: '$r'})
  await vi.advanceTimersByTimeAsync(120_000)
  await react('👍', {eventId: '$r'})
  expect([now()[0][1], sounds]).toEqual(['Ann reacted 👍\n“I bring the boat”', [true, false]])
})

it('leads to the message', async () => {
  const {react, tap, opened} = device()
  await react('👍')
  await tap()
  expect(opened).toEqual(['/#/room/!group%3Ax/message/%24mine'])
})

it('goes away once achat is on the screen', async () => {
  const {react, now} = device({windows: [{visibilityState: 'visible'}]})
  await react('👍')
  expect(now()).toEqual([])
})

it('is taken down once it was seen, here or elsewhere, or taken back, and a message’s stays', async () => {
  const room = (unreadReactions, unread = 1) => [{id: GROUP, unread, unreadInRoom: unread, unreadReactions, threads: []}]
  const start = async () => {
    const all = device()
    await all.react('👍')
    await all.push({threadId: null, event: said('Hi')})
    return all
  }
  const seen = await start()
  await seen.act(() => clearReadNotifications(room(1), unreadPlaces(room(1))))
  expect(seen.now()).toHaveLength(2)
  await seen.act(() => clearReadNotifications(room(0)))
  expect(seen.now().map(([, body]) => body)).toEqual(['New message from Ann'])
  const early = await start()
  await early.act(() => clearReadNotifications(room(0), new Set()))
  expect(early.now(), 'achat may not have heard of it yet').toHaveLength(2)
  await early.act(() => clearReactions('!other:x'))
  expect(early.now()).toHaveLength(2)
  await early.act(() => clearReactions(GROUP))
  expect(early.now()).toHaveLength(1)
})
