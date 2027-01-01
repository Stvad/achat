// @vitest-environment node
// Chrome: what's on the screen has its data, or a tap on it does nothing. Most of it is about Android. In any order: notification-order.fuzz.test.mjs.
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {forgetNotifications} from '../src/features/messagePush.ts'
import {closeNotifications} from '../src/features/pushSubscription.ts'
import {readFileSync} from 'node:fs'
import {IDBFactory} from 'fake-indexeddb'
import {device, GROUP, ROOMS} from './notificationDevice.mjs'

beforeEach(() => void vi.useFakeTimers({now: 1_000_000}))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const TAG = `${GROUP} room`
const text = body => ({event: {type: 'm.room.message', content: {msgtype: 'm.text', body}}})
const wait = ms => vi.advanceTimersByTimeAsync(ms)
const after = ms => () => new Promise(resolve => setTimeout(resolve, ms))
/** One that takes 200 ms from `showNotification` to the screen. */
const phoneOn = over => device({android: {check: after(100), pass: after(100)}, ...over})
const room = (unread, id = GROUP) => ({id, unread, unreadInRoom: unread, unreadReactions: [], threads: []})
const onScreen = ({screen}) => [...screen.values()].map(({title, body}) => [title, body])

it('leaves none behind when one is shown again with another number just before its chat is read', async () => {
  const phone = phoneOn()
  await phone.push({eventId: '$one', ...text('one')})
  await phone.push({eventId: '$two', ...text('two')})
  await wait(15_000)
  expect(onScreen(phone)).toEqual([['Dinner', expect.stringContaining('two')]])
  const corrected = phone.tell(GROUP, ['$one', '$two'], 1, {isSure: true})
  await wait(50)
  const read = phone.read([room(0)])
  await wait(10_000)
  await Promise.all([corrected, read])
  expect([onScreen(phone), phone.shown.size]).toEqual([[], 0])
})

it('takes down what was shown before Chrome was started anew, and has it say nothing until then', async () => {
  const phone = phoneOn()
  await phone.push(text('one'))
  await wait(5000)
  phone.restartBrowser()
  const read = phone.read([room(0)])
  await wait(300)
  await read
  expect(onScreen(phone)).toEqual([['achat', undefined]])
  expect(phone.history.at(-1)).toMatchObject({silent: true, renotify: false})
  expect(phone.shown.get(TAG), 'a tap would work').toBe(phone.screen.get(TAG))
  await wait(5000)
  expect(onScreen(phone)).toEqual([])
})

it('takes one down at once, also after the service worker was ended, if a page shows that Chrome wasn’t started anew since', async () => {
  for (const [stays, restart, waits] of [[true, 'start', 40_000], [false, 'start', 40_000], [true, 'start', 100], [false, 'restartBrowser', 40_000]]) {
    const windows = [{id: 'before', visibilityState: 'hidden'}]
    const phone = phoneOn({windows})
    await phone.push(text('one'))
    await wait(waits)
    phone[restart]()
    if (!stays) windows[0].id = 'after'
    await phone.read([room(0)])
    const isAtOnce = stays && waits > 3000
    expect(phone.history.length, `${stays} ${restart} ${waits}`).toBe(isAtOnce ? 1 : 2)
    if (isAtOnce) expect(onScreen(phone)).toEqual([])
    await wait(10_000)
    expect([onScreen(phone), phone.shown.size]).toEqual([[], 0])
  }
})

it('takes down one that has surely arrived without showing anything again', async () => {
  const phone = phoneOn()
  await phone.push(text('one'))
  await wait(5000)
  await phone.read([room(0)])
  expect([onScreen(phone), phone.history.length]).toEqual([[], 1])
})

it('shows nothing again while a chat that was read is taken down, and leaves what comes just then', async () => {
  const phone = phoneOn()
  await phone.push({eventId: '$one', ...text('one')})
  await wait(1)
  await phone.read([room(0)])
  await phone.read([room(0)])
  expect(phone.history).toHaveLength(2)
  const read = phone.read([room(0)])
  await phone.push({eventId: '$two', ...text('two')})
  await read
  await wait(10_000)
  expect(onScreen(phone)).toEqual([['Dinner', 'Bob: two']])
})

it.each([true, false])('leaves a message that is being shown for long while the one before is taken down (one after the other: %s)', async keepsOrder => {
  let ms = 0
  const phone = phoneOn({keepsOrder, before: () => after(ms)()})
  await phone.push({eventId: '$one', ...text('one')})
  await wait(5000)
  ms = 2500 // longer than anything waits for it
  const second = phone.push({eventId: '$two', ...text('two')})
  await wait(100)
  ms = 0
  const read = phone.read([room(0)])
  await wait(10_000)
  await Promise.all([second, read])
  expect(onScreen(phone)).toEqual([['Dinner', expect.stringContaining('two')]])
  expect(phone.shown.get(TAG)).toBe(phone.screen.get(TAG))
})

describe('when the browser takes long', () => {
  /** How long the next ones take, one after the other. */
  let [showing, looking] = [[], []]
  beforeEach(() => { [showing, looking] = [[], []] })
  const slowPhone = () => phoneOn({before: () => after(showing.shift() ?? 0)(), slowly: () => after(looking.shift() ?? 0)()})

  it('leaves a message alone that comes just before the one that was read goes', async () => {
    const phone = slowPhone()
    await phone.push({eventId: '$one', ...text('one')}, 10)
    const read = phone.read([room(0)])
    await wait(2900)
    await read
    looking = [1000] // of what takes the first one down, after 3 seconds
    await wait(500)
    const second = phone.push({eventId: '$two', ...text('two')})
    await wait(10_000)
    await second
    expect(onScreen(phone)).toEqual([['Dinner', 'Bob: two']])
    expect(phone.shown.get(TAG)).toBe(phone.screen.get(TAG))
  })

  it('leaves a message alone that has arrived before the browser says what was there', async () => {
    const phone = slowPhone()
    await phone.push({eventId: '$one', ...text('one')}, 10)
    const read = phone.read([room(0)])
    await wait(2900)
    await read
    looking = [5000] // of what takes the empty one down, after 3 seconds
    await wait(500)
    const second = phone.push({eventId: '$two', ...text('two')})
    await wait(20_000)
    await second
    expect(onScreen(phone)).toEqual([['Dinner', 'Bob: two']])
    expect(phone.shown.get(TAG)).toBe(phone.screen.get(TAG))
  })

  it('takes down none that came while it was looking', async () => {
    const phone = slowPhone()
    await phone.push({eventId: '$one', ...text('one')}, 10)
    await wait(5000)
    looking = [0, 2500] // the page, and then the service worker, for longer than a message waits for it
    const read = phone.read([room(0)])
    await wait(100)
    const second = phone.push({eventId: '$two', ...text('two')}, 10)
    await wait(10_000)
    await Promise.all([read, second])
    expect(onScreen(phone)[0][1]).toContain('two')
  })

  it('leaves a message alone that comes while it asks which pages are open', async () => {
    const windows = [{id: 'before', visibilityState: 'hidden'}]
    const phone = phoneOn({windows})
    await phone.push({eventId: '$one', ...text('one')})
    await wait(40_000)
    const matchAll = phone.self.clients.matchAll
    let isFirst = true
    phone.self.clients.matchAll = async (...given) => {
      if (isFirst) {
        isFirst = false
        await after(2500)()
      }
      return matchAll(...given)
    }
    const read = phone.read([room(0)])
    await wait(100)
    const second = phone.push({eventId: '$two', ...text('two')})
    await wait(10_000)
    await Promise.all([read, second])
    expect(onScreen(phone)[0]?.[1]).toContain('two')
  })

  it('shows no text, and none without its data, after signing out while it took long to show', async () => {
    const phone = slowPhone()
    showing = [8000]
    const first = phone.push({eventId: '$one', ...text('one')})
    await wait(1000)
    phone.signOut()
    await wait(20_000)
    await first
    // Every push has one, so there's one that says nothing.
    expect(onScreen(phone)).toEqual([['achat', 'New message']])
    expect(phone.shown.get(GROUP)).toBe(phone.screen.get(GROUP))
  })

  it('shows no text, and none without its data, after signing out while an older one takes long', async () => {
    const phone = slowPhone()
    showing = [8000]
    const pushes = [phone.push({eventId: '$one', ...text('one')})]
    await wait(100)
    pushes.push(phone.push({eventId: '$two', ...text('two')}))
    await wait(6500)
    for (const path of Object.keys(phone.kept)) delete phone.kept[path]
    const closed = phone.act(() => closeNotifications(tag => tag.startsWith('!')))
    await wait(40_000)
    await Promise.all([...pushes, closed])
    expect(onScreen(phone)).toEqual([['achat', 'New message']]) // every push has one
    expect(phone.shown.get(GROUP)).toBe(phone.screen.get(GROUP))
  })

  it.each([['the only one', 1, [6000], [5000]], ['the newer one', 2, [4000, 12_000], [0, 9000]]])('takes none down too early that the browser has noted, but hasn’t answered yet: %s', async (_, count, answering, arriving) => {
    const phone = device({android: {check: () => after(arriving.shift() ?? 0)(), pass: async () => {}}, after: () => after(answering.shift() ?? 0)()})
    const pushes = [phone.push({eventId: '$one', ...text('one')})]
    if (count === 2) {
      await wait(100)
      pushes.push(phone.push({eventId: '$two', ...text('two')}))
      await wait(7900)
    } else await wait(1000)
    const read = phone.read([room(0)])
    await wait(40_000)
    await Promise.all([...pushes, read])
    expect([onScreen(phone), phone.shown.size]).toEqual([[], 0])
  })

  it.each([7400, 7550, 12_000])('takes down two empty ones of which the first takes %d ms', async ms => {
    const phone = slowPhone()
    await phone.push({eventId: '$one', ...text('one')}, 10)
    showing = [ms]
    const reads = [phone.read([room(0)])]
    await wait(2500)
    reads.push(phone.read([room(0)]))
    await wait(40_000)
    await Promise.all(reads)
    expect([onScreen(phone), phone.shown.size]).toEqual([[], 0])
  })

  it('doesn’t take one that’s leaving for the message that it replaced', async () => {
    const phone = slowPhone()
    showing = [9000]
    const pushes = [phone.push({eventId: '$one', ...text('one')})]
    await wait(100)
    pushes.push(phone.push({eventId: '$two', ...text('two')}))
    await wait(3000)
    const read = phone.read([room(0)])
    await wait(100)
    pushes.push(phone.push({eventId: '$three', ...text('three')}))
    await wait(1000)
    expect(onScreen(phone)).toEqual([['Dinner', 'Bob: three']])
    await wait(20_000)
    await Promise.all([...pushes, read])
  })

  it('takes down one that was read while it took long to be shown again', async () => {
    const phone = slowPhone()
    await phone.push({eventId: '$one', ...text('one')}, 10)
    await phone.push({eventId: '$two', ...text('two')}, 10)
    await wait(5000)
    showing = [3000]
    const corrected = phone.tell(GROUP, ['$one', '$two'], 1, {isSure: true})
    await wait(50)
    const read = phone.read([room(0)])
    await wait(20_000)
    await Promise.all([corrected, read])
    expect([onScreen(phone), phone.shown.size]).toEqual([[], 0])
  })

  it('leaves a message alone that got there while it was looking, and so wasn’t seen', async () => {
    const phone = slowPhone()
    await phone.push({eventId: '$one', ...text('one')}, 10)
    await wait(5000)
    showing = [2500]
    const second = phone.push({eventId: '$two', ...text('two')}, 10)
    await wait(100)
    looking = [0, 1000]
    const read = phone.read([room(0)])
    await wait(10_000)
    await Promise.all([read, second])
    expect(onScreen(phone)[0]?.[1]).toContain('two')
  })

  it('brings nothing back that was taken down while a message looked for what’s there', async () => {
    const phone = slowPhone()
    await phone.push({eventId: '$one', ...text('one')}, 10)
    await wait(5000)
    looking = [2500]
    const second = phone.push({eventId: '$two', ...text('two')})
    await wait(100)
    const read = phone.read([room(0)])
    await wait(10_000)
    await Promise.all([read, second])
    expect(onScreen(phone)).toEqual([['Dinner', 'Bob: two']])
  })
})

it('takes down what was tapped at once, also if it’s from before Chrome was started anew, but not while it’s being shown again', async () => {
  const phone = phoneOn()
  await phone.push({eventId: '$one', ...text('one')})
  await phone.push({eventId: '$two', ...text('two')})
  await wait(5000)
  phone.restartBrowser()
  await phone.tap(TAG)
  expect([onScreen(phone), phone.history.length]).toEqual([[], 2])
  await phone.push({eventId: '$three', ...text('three')})
  await phone.push({eventId: '$four', ...text('four')})
  await wait(5000)
  await phone.tell(GROUP, ['$three', '$four'], 1, {isSure: true})
  await phone.tap(TAG)
  await wait(5000)
  expect([onScreen(phone), phone.shown.size]).toEqual([[], 0])
})

it('takes down nothing that has come since the app looked', async () => {
  let isNext = false
  const phone = phoneOn({slowly: async () => {
    if (!isNext) return
    isNext = false
    await phone.push({eventId: '$two', ...text('two')})
  }})
  await phone.push({eventId: '$one', ...text('one')})
  isNext = true
  await phone.read([room(0)])
  await wait(10_000)
  expect(onScreen(phone)[0][1]).toContain('two')
})

it('shows none for the open chat where the browser asks for none, and takes down what would lack the message', async () => {
  const windows = []
  for (const isAndroid of [true, false]) {
    windows.length = 0
    const phone = isAndroid ? phoneOn({windows}) : device({windows})
    await phone.push(text('one'))
    await wait(5000)
    windows.push({visibilityState: 'visible'})
    await phone.push(text('two'))
    expect([onScreen(phone), phone.history.length]).toEqual([[], 1])
    expect(phone.kept['/pushes'].at(-1)).toMatchObject({wasOpen: true})
  }
})

it('shows one for every push where the browser wants that, also for the open chat', async () => {
  const safari = device({isQuiet: false, windows: [{visibilityState: 'visible'}]})
  await safari.push(text('one'))
  expect([safari.history.length, safari.shown.size]).toEqual([1, 0])
})

it('doesn’t show one again for its number in the chat that somebody is reading', async () => {
  const phone = phoneOn()
  await phone.push({eventId: '$one', ...text('one')})
  await phone.push({eventId: '$two', ...text('two')})
  await phone.tell(GROUP, ['$one', '$two'], 1, {isSure: true, reading: {roomId: GROUP, threadId: null}})
  expect(phone.history).toHaveLength(2)
  await phone.tell(GROUP, ['$one', '$two'], 1, {isSure: true, reading: {roomId: '!other:x', threadId: null}})
  expect(phone.history).toHaveLength(3)
  for (const eventId of ['$three', '$four']) await phone.push({eventId, threadId: '$t', ...text(eventId)})
  const tellThread = reading => phone.tell(GROUP, ['$one', '$two'], 1, {threads: {$t: {left: 1, heard: ['$three', '$four']}}, isSure: true, reading})
  await tellThread({roomId: GROUP, threadId: '$t'})
  expect(phone.history).toHaveLength(5)
  await tellThread({roomId: GROUP, threadId: null})
  expect(phone.now(GROUP, '$t')[0], 'a thread that isn’t open').toBe('Thread in Dinner')
})

it.each([['doesn’t know how', () => {}, 3000], ['is ended meanwhile', ({ports: [port]}) => port.postMessage('heard'), 5000]])('has the page close them itself if the service worker %s', async (_, message, ms) => {
  const close = vi.fn()
  vi.stubGlobal('navigator', {serviceWorker: {getRegistration: async () => ({
    active: {postMessage: (data, ports) => message({data, ports})}, getNotifications: async () => [{tag: '!a:x', close}, {tag: 'reminder:1', close: () => { throw new Error('not this one') }}],
  })}})
  const closed = closeNotifications(tag => tag.startsWith('!'))
  await wait(ms - 100)
  expect(close).not.toHaveBeenCalled()
  await wait(200)
  await closed
  expect(close).toHaveBeenCalledOnce()
})

it('leaves a message alone that comes while the page waits for a service worker that doesn’t answer, and all once that isn’t wanted any more', async () => {
  for (const [isWanted, newer, expected] of [[true, true, 0], [true, false, 1], [false, false, 0]]) {
    const close = vi.fn()
    let [arrived, wanted] = ['$one', true]
    vi.stubGlobal('navigator', {serviceWorker: {getRegistration: async () => ({active: {postMessage: () => {}}, getNotifications: async () => [{tag: '!a:x', data: {arrived}, close}]})}})
    const closed = closeNotifications(() => true, () => wanted)
    await wait(1000)
    if (newer) arrived = '$two'
    wanted = isWanted
    await wait(5000)
    await closed
    expect(close, `${isWanted} ${newer}`).toHaveBeenCalledTimes(expected)
  }
})

it('keeps the service worker awake until it’s gone', async () => {
  const phone = phoneOn()
  await phone.push(text('one'))
  await phone.read([room(0)])
  await wait(2000)
  expect([phone.isAwake(), phone.shown.size]).toEqual([true, 1])
  await wait(3000)
  expect([phone.isAwake(), phone.shown.size]).toEqual([false, 0])
})

it('takes down only what was tapped, not a message that came before achat was up, and one without a tag, too', async () => {
  const phone = phoneOn()
  await phone.push({eventId: '$one', ...text('one')})
  await wait(5000)
  void phone.tap(TAG, undefined, after(1000))
  await phone.push({eventId: '$two', ...text('two')})
  await wait(10_000)
  expect(onScreen(phone)).toEqual([['Dinner', expect.stringContaining('two')]])
  const close = vi.fn()
  await phone.tap('', {tag: '', data: null, close})
  expect(close).toHaveBeenCalledOnce()
})

it('takes down a reminder that was only just shown so that it’s gone', async () => {
  const phone = phoneOn()
  for (const time of ['first', 'second']) {
    await phone.remind('one')
    expect(phone.shown.size).toBe(1)
    await phone.act(() => closeNotifications(tag => tag.startsWith('reminder:')))
    await wait(10_000)
    expect([onScreen(phone), phone.shown.size], time).toEqual([[], 0])
  }
})

it('takes down that of a thread while it’s open, also if it can’t be read what was chosen', async () => {
  const windows = []
  const phone = phoneOn({windows})
  await phone.push({threadId: '$t', ...text('one')})
  await wait(5000)
  windows.push({id: 'page', visibilityState: 'visible', open: [{roomId: GROUP, threadId: '$t'}]})
  phone.breakAt('/show')
  await phone.push({threadId: '$t', ...text('two')}, 5000)
  expect([onScreen(phone), phone.shown.size]).toEqual([[], 0])
})

it('goes by the database that the page and the service worker share, until somebody signs out', async () => {
  vi.useFakeTimers({now: 1_000_000, toFake: ['setTimeout', 'clearTimeout', 'Date']})
  /** The database goes on by itself, and gets its time in between. */
  const pass = async ms => {
    for (let past = 0; past < ms; past += 50) {
      for (let turn = 0; turn < 15; turn++) await new Promise(resolve => setImmediate(resolve))
      await wait(50)
    }
  }
  const indexedDB = new IDBFactory()
  const page = {}
  new Function('self', 'indexedDB', 'caches', readFileSync('public/sw/kept.js', 'utf8'))(page, indexedDB, {has: async () => false, delete: async () => {}})
  const kept = await page.keptForNotifications.make()
  const choose = show => kept.put('/show', Response.json({show}))
  await choose('message')
  await kept.put('/rooms', Response.json(ROOMS))
  const phone = phoneOn({indexedDB, show: null, rooms: {}})
  void phone.push(text('one'))
  await pass(4000)
  expect(onScreen(phone)).toEqual([['Dinner', 'Bob: one']])
  void phone.read([room(0)])
  await pass(4000)
  expect(onScreen(phone)).toEqual([])
  await choose('name')
  void phone.push(text('two'))
  await pass(4000)
  expect(onScreen(phone)).toEqual([['Dinner', 'New message from Bob']])
  void phone.push(text('three'))
  await page.keptForNotifications.forget()
  void phone.act(() => closeNotifications(() => true))
  await pass(8000)
  expect(onScreen(phone).flat().join(), 'also that on its way').not.toMatch(/Dinner|Bob/)
  void phone.push(text('four'))
  await pass(4000)
  expect(onScreen(phone), 'with the one from before').toEqual([['achat', '2 new messages']])
})

describe('while the browser says that achat is on the screen', () => {
  it.each([['is there', {}, []], ['is from before it could say so', {isOld: true}, [['Dinner', expect.stringMatching(/one[^]*two/)]]], ['is from before it could say where', {cantSayWhere: true}, [['Dinner', expect.stringMatching(/one[^]*two/)]]], ['isn’t there after all', {pretends: true}, [['Dinner', expect.stringMatching(/one[^]*two/)]]], ['has nobody in front of it', {isLeft: true}, [['Dinner', expect.stringMatching(/one[^]*two/)]]]])('goes by the page, which %s', async (_, page, left) => {
    const windows = []
    const phone = phoneOn({windows})
    await phone.push({eventId: '$one', ...text('one')}, 5000)
    windows.push({id: 'page', visibilityState: 'visible', ...page})
    await phone.push({eventId: '$two', ...text('two')}, 10_000)
    expect(onScreen(phone)).toEqual(left)
  })

  it('waits for one that’s busy', async () => {
    const phone = phoneOn({windows: [{id: 'page', visibilityState: 'visible', busyFor: 700}]})
    await phone.push({eventId: '$one', ...text('one')}, 5000)
    expect(phone.history).toEqual([])
  })

  it('waits a second at most for its answer, also if the clock is set back', async () => {
    const phone = phoneOn({windows: [{id: 'page', visibilityState: 'visible', pretends: true}]})
    const pushed = phone.push({eventId: '$one', ...text('one')})
    await wait(500)
    vi.setSystemTime(Date.now() - 3_600_000)
    await wait(650)
    await pushed
    expect(phone.history).toHaveLength(1)
  })

  it.each([['nobody is', {isLeft: true}], ['the page is from before it could say what’s open', {cantSayWhere: true}]])('doesn’t wait where %s', async (_, page) => {
    const phone = phoneOn({windows: [{id: 'page', visibilityState: 'visible', ...page}]})
    await phone.push({eventId: '$one', ...text('one')}, 50)
    expect(phone.history).toHaveLength(1)
  })

  it('needs one page with somebody there, of several', async () => {
    const page = {visibilityState: 'visible'}
    const phone = phoneOn({windows: [{...page, id: 'left', isLeft: true}, {...page, id: 'used', busyFor: 100}]})
    await phone.push({eventId: '$one', ...text('one')}, 5000)
    expect(phone.history).toEqual([])
  })

  it('shows one in Safari with a sound, and leaves it there, if nobody is', async () => {
    const mac = device({isSafari: true, windows: [{id: 'page', visibilityState: 'visible', isLeft: true}]})
    await mac.push({eventId: '$one', ...text('one')}, 5000)
    expect([mac.history.map(({silent}) => silent), [...mac.shown.values()].map(({title}) => title)]).toEqual([[false], ['Dinner']])
  })
})

describe('while somebody uses achat', () => {
  const [room, thread] = [null, '$t'].map(threadId => ({roomId: GROUP, threadId}))
  const using = (...open) => ({id: 'page', visibilityState: 'visible', open})
  const reaction = {threadId: undefined, event: {type: 'm.reaction', content: {'m.relates_to': {rel_type: 'm.annotation', event_id: '$mine', key: '👍'}}}}
  const invitation = {roomId: '!new:x', room: 'Boats', event: {type: 'm.room.member', content: {membership: 'invite'}}}
  it.each([
    ['a room', [room], ['room']],
    ['a thread over its room', [thread], ['thread']],
    ['a thread beside its room', [room, thread], ['room', 'thread']],
    ['another chat', [{roomId: '!other:x', threadId: null}], []],
    ['a thread of another chat', [{roomId: '!other:x', threadId: '$t'}], []],
    ['only the list', [], []],
  ])('leaves out what’s in front of them, and announces everything else with a sound: %s', async (_, open, quiet) => {
    for (const [what, over] of Object.entries({room: text('one'), thread: {threadId: '$t', ...text('one')}, 'another thread': {threadId: '$u', ...text('one')}, invitation})) {
      const phone = phoneOn({windows: [using(...open)]})
      await phone.push(over, 5000)
      expect(phone.history.map(({silent}) => silent), what).toEqual(quiet.includes(what) ? [] : [false])
      expect(phone.screen.size, what).toBe(quiet.includes(what) ? 0 : 1)
    }
  })

  it('leaves out a reaction only where something of its room is open, because it doesn’t say in which thread it is', async () => {
    for (const [open, isQuiet] of [[[room], true], [[thread], true], [[{roomId: '!other:x', threadId: null}], false], [[], false]]) {
      const phone = phoneOn({windows: [using(...open)]})
      await phone.push(reaction, 5000)
      expect(phone.screen.size).toBe(isQuiet ? 0 : 1)
    }
  })

  it('goes by all windows with somebody in front', async () => {
    for (const [windows, isQuiet] of [
      [[using(), using(room)], true], [[{...using(room), isLeft: true}, using()], false], [[{...using(room), isLeft: true}, using(room)], true],
      [[{...using(room), pretends: true}, using(room)], true], [[using(thread), using()], false],
    ]) {
      const phone = phoneOn({windows: windows.map((one, i) => ({...one, id: `page ${i}`}))})
      await phone.push(text('one'), 5000)
      expect(phone.screen.size, JSON.stringify(windows)).toBe(isQuiet ? 0 : 1)
    }
  })

  it('doesn’t wait for a window in the background', async () => {
    const phone = phoneOn({windows: [{id: 'back', visibilityState: 'hidden'}, using()]})
    await phone.push(text('one'), 50)
    expect(phone.history).toHaveLength(1)
  })

  it('shows one for every push in Safari, and leaves those that aren’t for what’s open', async () => {
    const ipad = device({isSafari: true, windows: [using(thread)]})
    await ipad.push({threadId: '$t', ...text('one')}, 1000)
    await ipad.push(text('two'), 1000)
    expect([ipad.history.map(({silent}) => silent), [...ipad.shown.values()].map(({body}) => body)]).toEqual([[true, false], [expect.stringContaining('two')]])
  })

  it('leaves one about the whole room that says nothing of where, because of what’s in another thread', async () => {
    const phone = phoneOn({show: 'nothing', windows: [using(room)]})
    await phone.push({threadId: '$t', ...text('one')}, 5000)
    await phone.push(text('two'), 5000)
    expect([onScreen(phone), phone.history.length]).toEqual([[['achat', 'New message']], 1])
  })

  describe('with “Only that something came”, where the server sends only ids', () => {
    const only = eventId => ({eventId, threadId: undefined, sender: undefined, event: undefined})
    const threadOf = eventId => ({$inRoom: null, $inThread: '$t'})[eventId]
    it.each([
      ['a room', [room], ['$inRoom']], ['a thread over its room', [thread], ['$inThread']], ['both', [room, thread], ['$inRoom', '$inThread']],
      ['another chat', [{roomId: '!other:x', threadId: null}], []],
    ])('goes by where the page says that a message is, and announces what it can’t find: %s', async (_, open, quiet) => {
      for (const eventId of ['$inRoom', '$inThread', '$unknown']) {
        const phone = phoneOn({show: 'nothing', windows: [{...using(...open), threadOf}]})
        await phone.push(only(eventId), 5000)
        expect(phone.screen.size, eventId).toBe(quiet.includes(eventId) ? 0 : 1)
      }
    })

    it('leaves the one that’s there, which can be about another thread', async () => {
      const windows = []
      const phone = phoneOn({show: 'nothing', windows})
      await phone.push(only('$inThread'), 5000)
      windows.push({...using(room), threadOf})
      await phone.push(only('$inRoom'), 5000)
      expect([onScreen(phone), phone.history.length]).toEqual([[['achat', 'New message']], 1])
    })
  })

  it('tells achat of each that it shows, which may have been read by then, and leaves the number on the icon to achat', async () => {
    const page = {...using(), told: []}
    const phone = phoneOn({windows: [page]})
    await phone.push(text('one'), 5000)
    expect(page.told).toEqual([{announced: true}])
    expect(phone.setAppBadge).not.toHaveBeenCalled()
  })

  it('goes by achat’s number again although the clock was set back', async () => {
    const phone = phoneOn({windows: [using()]})
    await phone.push({eventId: '$one', ...text('one')}, 5000)
    await phone.push({eventId: '$two', ...text('two')}, 5000)
    vi.setSystemTime(Date.now() - 3_600_000)
    await phone.tell(GROUP, ['$one'], 1, {isSure: true})
    await wait(2000)
    expect(onScreen(phone)[0][1]).not.toContain('one')
  })

  it('doesn’t go by the number of an achat that may not have heard of a message yet', async () => {
    const phone = phoneOn({windows: [using()]})
    await phone.push({eventId: '$one', ...text('one')}, 5000)
    await phone.push({eventId: '$two', ...text('two')}, 5000)
    await phone.tell(GROUP, ['$one'], 1, {isSure: true})
    await wait(2000)
    expect(onScreen(phone)[0][1]).toMatch(/one[^]*two/)
    await wait(10_000)
    await phone.tell(GROUP, ['$one'], 1, {isSure: true})
    await wait(2000)
    expect(onScreen(phone)[0][1], 'by now it has').not.toContain('one')
  })
})

describe('on a computer, where Chromium forgets one that somebody asks for while it’s being shown', () => {
  const whileAPageLooks = async show => {
    const computer = device({computer: {display: after(20)}})
    const shown = show(computer)
    await wait(10)
    await computer.self.registration.getNotifications() // as an open achat does when it hears of the message
    await wait(1000)
    await shown
    return computer
  }

  it('shows it again without a sound, so that a tap on it works, and it goes once it’s read', async () => {
    const computer = await whileAPageLooks(({push}) => push(text('one')))
    expect(onScreen(computer)).toEqual([['Dinner', expect.stringContaining('one')]])
    expect(computer.shown.get(TAG), 'it has its data').toBe(computer.screen.get(TAG))
    expect(computer.history.map(({body, silent, renotify}) => [body, silent, renotify])).toEqual([[expect.stringContaining('one'), false, true], [expect.stringContaining('one'), true, false]])
    await computer.read([room(0)])
    expect(onScreen(computer)).toEqual([])
  })

  it('does the same with a reminder', async () => {
    const computer = await whileAPageLooks(({remind}) => remind('one'))
    expect(computer.shown.get('reminder:one')).toBe(computer.screen.get('reminder:one'))
    expect(computer.history.map(({silent = false, renotify}) => [silent, renotify])).toEqual([[false, true], [true, false]])
  })

  it('does so also if another one is taken down just then', async () => {
    const computer = device({computer: {display: after(20)}, slowly: tag => tag && after(5)()})
    await computer.push(text('one'), 1000)
    await computer.remind('one')
    await wait(16)
    const read = computer.read([room(0)])
    await wait(1000)
    await read
    expect(onScreen(computer)).toEqual([['achat', 'Reminder about a message']])
    expect(computer.shown.get('reminder:one')).toBe(computer.screen.get('reminder:one'))
  })

  it('leaves the newer one there, with both messages, if the older took longer than its turn', async () => {
    const takes = [2200, 100]
    const computer = device({computer: {display: () => after(takes.shift() ?? 20)()}})
    const first = computer.push(text('one'))
    await wait(100)
    const second = computer.push(text('two'))
    await wait(2050)
    await computer.self.registration.getNotifications()
    await wait(10_000)
    await Promise.all([first, second])
    expect(onScreen(computer)).toEqual([['Dinner (2)', expect.stringMatching(/one[^]*two/)]])
    expect(computer.shown.get(TAG)).toBe(computer.screen.get(TAG))
  })

  it('brings nothing back that was read while it took long to be shown again', async () => {
    const holds = [0, 0, 2600]
    const computer = device({computer: {display: after(20)}, before: () => after(holds.shift() ?? 0)()})
    await computer.push({eventId: '$one', ...text('one')}, 1000)
    await computer.push({eventId: '$two', ...text('two')}, 1000)
    const corrected = computer.tell(GROUP, ['$one', '$two'], 1, {isSure: true})
    await wait(50)
    const read = computer.read([room(0)])
    await wait(20_000)
    await Promise.all([corrected, read])
    expect(onScreen(computer)).toEqual([])
  })

  it('doesn’t put it over a message that has come while the browser took long to say what’s there', async () => {
    const [takes, computer] = [[1500, 0], device({computer: {display: () => after(takes.shift() ?? 0)()}, slowly: tag => tag && after(900)()})]
    const first = computer.push(text('one'))
    await wait(100)
    const second = computer.push(text('two')) // waits its turn, but not for ever
    await wait(900)
    await computer.self.registration.getNotifications()
    await wait(10_000)
    await Promise.all([first, second])
    expect(onScreen(computer)).toEqual([['Dinner', expect.stringContaining('two')]])
  })
})

it.each([
  ['on a computer if nobody asked meanwhile', {computer: {display: after(20)}}],
  ['on a computer that doesn’t say what’s there', {computer: {display: after(20)}, slowly: tag => tag && new Promise(() => {})}],
  ['on Android, also if it’s gone at once', {android: {check: after(0), pass: after(0)}, listed: () => []}],
  ['in Safari, also if it’s gone at once', {isSafari: true, listed: () => []}],
])('shows one only once %s', async (_, over) => {
  const one = device(over)
  const pushed = one.push(text('one'))
  await wait(3000)
  await pushed
  expect(one.history).toHaveLength(1)
})

describe('in Safari, which keeps several with the same tag', () => {
  const says = ({shown}) => [...shown.values()].map(({body}) => body)

  it('takes them all down once the chat is read, and what comes just then stays', async () => {
    const phone = device({isSafari: true})
    for (const id of ['one', 'two', 'two', 'three']) await phone.push({eventId: `$${id}`, ...text(id)}) // the homeserver can send one again
    expect(phone.shown.size).toBe(4)
    const read = phone.read([room(0)])
    const last = phone.push({eventId: '$four', ...text('four')})
    await wait(1000)
    await Promise.all([read, last])
    expect(says(phone)).toEqual([expect.stringContaining('four')])
  })

  it.each([['oldest', all => all], ['newest', all => all.toReversed()]])('carries on from the last one, also if the %s is listed first', async (_, listed) => {
    const phone = device({isSafari: true, listed})
    for (const id of ['one', 'two', 'three', 'four', 'four']) await phone.push({eventId: `$${id}`, ...text(id)}, 100) // the homeserver can send one again
    for (const {title, body} of phone.history.slice(-2)) expect([title, body]).toEqual(['Dinner (4)', expect.stringMatching(/one[^]*two[^]*three[^]*four/)])
  })

  it('takes down each that was shown while the chat is open', async () => {
    const phone = device({isSafari: true, windows: [{visibilityState: 'visible'}]})
    for (const id of ['one', 'two']) await phone.push({eventId: `$${id}`, ...text(id)})
    await wait(100)
    expect([phone.history.length, says(phone)]).toEqual([2, []])
  })

  it.each([1000, 6000])('leaves no text after signing out while a message is being shown for %d ms', async takes => {
    let ms = 0
    const phone = device({isSafari: true, before: () => after(ms)()})
    await phone.push({eventId: '$one', ...text('one')}, 10)
    ms = takes
    const second = phone.push({eventId: '$two', ...text('two')})
    await wait(500)
    for (const path of Object.keys(phone.kept)) delete phone.kept[path]
    const closed = phone.act(() => closeNotifications(tag => tag.startsWith('!')))
    await wait(30_000)
    await Promise.all([second, closed])
    expect(says(phone)).toEqual(['New message'])
  })

  it.each(['answers', 'says nothing', 'hears it and is ended', 'can’t be asked'])('leaves nothing after signing out, and ends the subscription, when the service worker %s', async how => {
    const phone = device({isSafari: true})
    for (const id of ['one', 'two', 'three']) await phone.push({eventId: `$${id}`, ...text(id)})
    const {registration} = phone.self
    const unsubscribe = vi.fn()
    const manager = {getSubscription: async () => ({unsubscribe})}
    registration.pushManager = manager
    if (how !== 'answers') registration.active = {postMessage: (_, [port]) => {
      if (how === 'can’t be asked') throw new DOMException('It has ended', 'InvalidStateError')
      if (how !== 'says nothing') port.postMessage('heard')
    }}
    let signedOut
    await phone.act(async () => {
      Object.assign(navigator, {userAgent: '', setAppBadge: async () => {}})
      Object.assign(navigator.serviceWorker, {ready: Promise.resolve(registration)})
      vi.stubGlobal('window', {PushManager: class {}, Notification: class {}})
      vi.stubGlobal('matchMedia', () => ({matches: true}))
      vi.stubGlobal('localStorage', {getItem: () => null, setItem: () => {}, removeItem: () => {}})
      vi.stubGlobal('keptForNotifications', {forget: async () => { for (const path of Object.keys(phone.kept)) delete phone.kept[path] }})
      signedOut = forgetNotifications(() => true)
    })
    await wait(100)
    expect(unsubscribe, 'without waiting').toHaveBeenCalled()
    await wait(9000) // and signing out waits for ten seconds
    await signedOut
    expect(says(phone)).toEqual([])
  })
})

it('takes down one that was corrected, and not the message that came while it looked', async () => {
  const looking = []
  const phone = phoneOn({slowly: () => looking.length && after(looking.shift())()})
  await phone.push({eventId: '$one', ...text('one')})
  await phone.push({eventId: '$two', ...text('two')})
  await phone.tell(GROUP, ['$one', '$two'], 1, {isSure: true})
  await wait(5000)
  looking.push(2500)
  const told = phone.tell(GROUP, ['$one', '$two'], 0, {isSure: true})
  await wait(100)
  const third = phone.push({eventId: '$three', ...text('three')}, 10)
  await wait(20_000)
  await Promise.all([told, third])
  expect(onScreen(phone)[0]?.[1]).toContain('three')
})

it('shows a message with less in it although it was taken down for saying more, also while an older one hangs', async () => {
  const showing = [9000, 500]
  const phone = phoneOn({before: () => after(showing.shift() ?? 0)()})
  const pushes = [phone.push({eventId: '$one', ...text('one')})]
  await wait(100)
  pushes.push(phone.push({eventId: '$two', ...text('two')}))
  await wait(2200)
  phone.kept['/show'] = {show: 'name'}
  await wait(3000)
  expect(onScreen(phone)).toEqual([['Dinner', 'New message from Bob']])
  await wait(20_000)
  await Promise.all(pushes)
})

it('leaves a message on the screen that came before the empty one was there', async () => {
  const showing = [0, 5000]
  const phone = phoneOn({before: () => after(showing.shift() ?? 0)()})
  await phone.push({eventId: '$one', ...text('one')}, 10)
  const read = phone.read([room(0)])
  await wait(100)
  const second = phone.push({eventId: '$two', ...text('two')})
  await wait(20_000)
  await Promise.all([read, second])
  expect(onScreen(phone)).toEqual([[expect.stringContaining('Dinner'), expect.stringContaining('two')]])
  expect(phone.shown.get(TAG)).toBe(phone.screen.get(TAG))
})

it('has the page close them itself if the service worker can’t be asked', async () => {
  const close = vi.fn()
  const postMessage = () => { throw new DOMException('It has ended', 'InvalidStateError') }
  vi.stubGlobal('navigator', {serviceWorker: {getRegistration: async () => ({active: {postMessage}, getNotifications: async () => [{tag: '!a:x', data: null, close}]})}})
  await closeNotifications(() => true)
  expect(close).toHaveBeenCalledOnce()
})

it('takes down many after Chrome was started anew, however long that takes, without the page closing any itself', async () => {
  const phone = phoneOn({keepsOrder: true, before: () => after(ms)()})
  let ms = 0
  const ids = Array.from({length: 20}, (_, i) => `!room${i}:x`)
  for (const roomId of ids) {
    phone.kept['/rooms'][roomId] = {name: 'Dinner', encrypted: false}
    await phone.push({roomId, eventId: `$${roomId}`, ...text('one')}, 10)
  }
  await wait(5000)
  phone.restartBrowser()
  ms = 400
  const read = phone.read(ids.map(id => room(0, id)))
  await wait(30_000)
  await read
  expect([onScreen(phone), phone.shown.size]).toEqual([[], 0])
})

it('takes down an empty one that stayed because the service worker was ended, also while achat is in the background', async () => {
  const phone = phoneOn()
  await phone.push(text('one'))
  await phone.read([room(0)])
  await wait(1000)
  phone.restartBrowser()
  await wait(10_000)
  expect(onScreen(phone)).toEqual([['achat', undefined]])
  const read = phone.read([room(0)], new Set())
  await wait(10_000)
  await read
  expect([onScreen(phone), phone.shown.size]).toEqual([[], 0])
})
