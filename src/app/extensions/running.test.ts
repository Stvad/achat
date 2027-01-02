import {createHash} from 'node:crypto'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {actionsFacet, textLinksFacet, type OpenRoomAction, type Place} from '../extensionPoints'
import {forgetExtensions} from './code'
import {createExtensions} from './running'

const [ROOM, OTHER, ME] = ['!a:x', '!b:x', '@ann:x']
const NOTE = 'achat.extensions-running'
/** Whose code has the word, as the next start would read it. */
const noted = () => (JSON.parse(localStorage.getItem(NOTE) ?? '{"running": []}') as {running: string[]}).running
const one = (eventId = '$1', id = 'links') => ({id, eventId, addedBy: '@bob:x'})
const settle = () => new Promise(resolve => setTimeout(resolve))

/** What the browser keeps. */
let kept: Map<string, string>
/** Code by its text. It stands for what the browser would make of it. */
let programs: Record<string, unknown>
const load = vi.fn(async (address: string) => {
  const source = kept.get(address)
  if (source === undefined || !(source in programs)) throw new Error('not there')
  return {default: programs[source] as never}
})
const linking = (find: (text: string) => unknown = () => [{start: 0, end: 1, href: 'https://x.example/'}], id = 'links') =>
  ({textLinksFacet: points}: {textLinksFacet: typeof textLinksFacet}) => points.of({id, find: find as never})

beforeEach(() => {
  kept = new Map()
  programs = {good: linking(), better: linking()}
  localStorage.clear()
  load.mockClear()
  vi.stubGlobal('caches', {
    open: async () => ({
      put: async (key: string, value: Response) => void kept.set(key, await value.text()),
      match: async (key: string) => (kept.has(key) ? new Response(kept.get(key)) : undefined), delete: async (key: string) => kept.delete(key),
    }),
    delete: async () => kept.clear(),
  })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
})
const pages: {dispose(): void}[] = []
afterEach(() => {
  pages.splice(0).forEach(page => page.dispose())
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

/** One start of achat. The page before it was closed, unless it `hung`: then nothing in it can happen any more. */
const start = ({userId = ME, safe = false, hung = false} = {}) => {
  if (!hung) pages.splice(0).forEach(page => page.dispose())
  const runtime = resolveFacetRuntimeSync([])
  const extensions = createExtensions({runtime, userId, safe, load})
  pages.push(extensions)
  return {
    extensions, runtime,
    links: (roomId = ROOM) => extensions.layers.read(textLinksFacet, roomId).flatMap(({find}) => find('text')).length,
    state: (extension = one(), roomId = ROOM) => extensions.state(roomId, extension).kind,
  }
}
const running = async (source = 'good') => {
  const page = start()
  page.extensions.follow(ROOM, [one()])
  await page.extensions.turnOn(ROOM, one(), source)
  await settle()
  return page
}

/** As when the browser's storage is full. */
const refuse = (refused: (key: string) => boolean) => {
  const real = localStorage
  vi.stubGlobal('localStorage', new Proxy(real, {get: (_, name) => {
    if (name === 'setItem') return (key: string, value: string) => { if (refused(key)) throw new Error('full'); real.setItem(key, value) }
    const value = Reflect.get(real, name) as unknown
    return typeof value === 'function' ? value.bind(real) : value
  }}))
}

it('runs nothing that wasn’t turned on', async () => {
  const {extensions, state, links} = start()
  extensions.follow(ROOM, [one()])
  await settle()
  expect(load).not.toHaveBeenCalled()
  expect(state()).toBe('new')
  expect(links()).toBe(0)
})

it('runs the copy of what was turned on, in its room only, and again at the next start', async () => {
  const {state, links} = await running()
  expect(state()).toBe('on')
  expect([links(), links(OTHER)]).toEqual([1, 0])
  const [address] = kept.keys()
  expect(address).toMatch(new RegExp(`^/extension/[0-9a-f-]{36}/${createHash('sha256').update('good').digest('hex')}\\.js$`))
  const next = start()
  expect(load).toHaveBeenCalledOnce()
  next.extensions.follow(ROOM, [one()])
  await settle()
  expect(load).toHaveBeenLastCalledWith(address)
  expect(next.links()).toBe(1)
  expect(await next.extensions.approved(ROOM, one())).toBe('good')
})

it('doesn’t run what couldn’t be saved as approved', async () => {
  const {extensions, state} = start()
  extensions.follow(ROOM, [one()])
  refuse(() => true)
  await expect(extensions.turnOn(ROOM, one(), 'good')).rejects.toThrow('full')
  await settle()
  expect(load).not.toHaveBeenCalled()
  expect(state()).toBe('new')
  expect(kept.size).toBe(0)
})

it('goes on with the old version, and asks about the new one', async () => {
  const {extensions, state, links} = await running()
  extensions.follow(ROOM, [one('$2')])
  await settle()
  expect(state(one('$2'))).toBe('changed')
  expect([links(), ...kept.values()]).toEqual([1, 'good'])
  expect(await extensions.approved(ROOM, one('$2'))).toBeNull()
  await extensions.turnOn(ROOM, one('$2'), 'better')
  await settle()
  expect(links()).toBe(1)
  expect([...kept.values()], 'the old code is gone').toEqual(['better'])
})

it('stops one that the room doesn’t have any more, and one that’s turned off', async () => {
  const {extensions, state, links} = await running()
  extensions.follow(ROOM, [])
  expect(links()).toBe(0)
  extensions.follow(ROOM, [one()])
  await settle()
  expect(links()).toBe(1)
  await extensions.turnOff(ROOM, one())
  expect(links()).toBe(0)
  expect(state()).toBe('off')
  expect(kept.size).toBe(0)
})

it('doesn’t start one that was turned off while it was loading', async () => {
  const {extensions, links} = start()
  let loaded: (module: {default: never}) => void = () => {}
  load.mockImplementationOnce(() => new Promise(resolve => { loaded = resolve }))
  extensions.follow(ROOM, [one()])
  await extensions.turnOn(ROOM, one(), 'good')
  await extensions.turnOff(ROOM, one())
  loaded({default: programs.good as never})
  await settle()
  expect(links()).toBe(0)
})

it('runs none after a safe start, and forgets nothing', async () => {
  await running()
  load.mockClear()
  const safe = start({safe: true})
  safe.extensions.follow(ROOM, [one()])
  await settle()
  expect(load).not.toHaveBeenCalled()
  expect(safe.state()).toBe('safe')
  const next = start()
  next.extensions.follow(ROOM, [one()])
  await settle()
  expect(next.state()).toBe('on')
})

it('keeps decisions apart by account, and signing out forgets them all', async () => {
  await running()
  const other = start({userId: '@cat:x'})
  other.extensions.follow(ROOM, [one()])
  await settle()
  expect(other.state()).toBe('new')
  expect(load).toHaveBeenCalledOnce()
  await forgetExtensions()
  expect(start().state()).toBe('new')
  expect(kept.size).toBe(0)
  await running()
  vi.stubGlobal('caches', {delete: async () => { throw new Error('broken') }})
  await expect(forgetExtensions()).rejects.toThrow('broken')
  expect(start().state(), 'whatever fails').toBe('new')
})

it('keeps what the next login approves, although the tab in which someone signed out was frozen meanwhile', async () => {
  let goOn = () => {}
  const deleted = new Promise<boolean>(resolve => { goOn = () => resolve(true) })
  const forgotten = (vi.spyOn(caches, 'delete').mockReturnValue(deleted), forgetExtensions())
  await running() // in another tab, but this device's storage is the same
  goOn()
  await forgotten
  expect(start().state()).not.toBe('new')
})

it('says when one can’t be started', async () => {
  programs = {throws: () => { throw new Error('broken') }, empty: () => [], other: () => ({type: 'facet-contribution', facet: {id: 'else'}, value: 1})}
  for (const source of ['throws', 'empty', 'other', 'missing']) {
    const {state, links} = await running(source)
    expect([source, state(), links()]).toEqual([source, 'failed', 0])
  }
})

it('takes no answer for text it throws on, and goes on with the next', async () => {
  programs = {picky: linking(text => { if (text === 'text') throw new Error('unexpected'); return [{start: 0, end: 1, href: ''}] })}
  const {extensions, links, state} = await running('picky')
  expect(links()).toBe(0)
  expect(extensions.layers.read(textLinksFacet, ROOM)[0].find('else')).toHaveLength(1)
  expect(state()).toBe('on')
})

it.each([[null], [undefined], [7], [[null]]])('takes %j for no links', async answer => {
  programs = {odd: linking(() => answer)}
  expect((await running('odd')).links()).toBe(0)
})

it('turns one off that is too slow, until the next start', async () => {
  let clock = 0
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
  programs = {slow: linking(() => { clock += 201; return [] }), quick: linking(() => { clock += 199; return [] })}
  const quick = await running('quick')
  quick.links()
  quick.links()
  await settle()
  expect(quick.state()).toBe('on')
  const slow = await running('slow')
  const [{find}] = slow.extensions.layers.read(textLinksFacet, ROOM)
  find('text')
  await settle()
  expect(slow.state(), 'once can be the computer’s fault').toBe('on')
  find('text')
  find('text')
  expect(clock, 'not asked a third time').toBe(2 * 199 + 2 * 201)
  await settle()
  expect(slow.state()).toBe('slow')
  expect(slow.extensions.layers.read(textLinksFacet, ROOM)).toEqual([])
  const next = start()
  next.extensions.follow(ROOM, [one()])
  await settle()
  expect(next.state()).toBe('on')
})

it('goes on with a new version when the old one, still in use somewhere, turns out too slow', async () => {
  let clock = 0
  vi.spyOn(performance, 'now').mockImplementation(() => clock)
  programs = {slow: linking(() => { clock += 201; return [] }), good: linking()}
  const {extensions, state, links} = await running('slow')
  const [old] = extensions.layers.read(textLinksFacet, ROOM)
  extensions.follow(ROOM, [one('$2')])
  await extensions.turnOn(ROOM, one('$2'), 'good')
  await settle()
  old.find('text')
  old.find('text')
  await settle()
  expect([state(one('$2')), links()]).toEqual(['on', 1])
})

/** What a page leaves behind that never gets past this point. */
const hangs = () => {
  const note = localStorage.getItem(NOTE)!
  return () => localStorage.setItem(NOTE, note)
}

it('leaves off what achat got stuck in at the last start, however late, and only that', async () => {
  let stuck = () => {}
  programs = {good: linking(), 'good, too': linking(), bad: linking(text => { if (text === 'text') stuck = hangs(); return [] }, 'others')}
  const both = [one(), one('$2', 'a\nb')]
  const page = start()
  page.extensions.follow(ROOM, both)
  await page.extensions.turnOn(ROOM, both[0], 'good')
  await page.extensions.turnOn(ROOM, both[1], 'bad')
  await settle()
  page.links() // and here it hangs: nothing after this happens
  stuck()
  load.mockClear()
  const next = start({hung: true})
  next.extensions.follow(ROOM, both)
  await settle()
  expect([next.state(both[0]), next.state(both[1])]).toEqual(['on', 'stuck'])
  expect(load).toHaveBeenCalledOnce()
  await next.extensions.turnOn(ROOM, both[1], 'good, too')
  await settle()
  expect(next.state(both[1])).toBe('on')
})

it('writes the note before any of its code runs, and not at all means not running', async () => {
  const seen: string[][] = []
  const look = () => seen.push(noted())
  programs = {noting: (points: never) => { look(); return linking(() => { look(); return [] })(points) }}
  load.mockImplementationOnce(async () => { look(); return {default: programs.noting as never} })
  const {links} = await running('noting')
  links()
  expect(seen).toEqual(Array(3).fill([expect.stringContaining('links')]))
  await settle()
  expect(noted(), 'it came back').toEqual([])
  const page = start()
  refuse(key => key === NOTE)
  load.mockClear()
  page.extensions.follow(ROOM, [one()])
  await settle()
  expect(load).not.toHaveBeenCalled()
  expect(page.state()).toBe('failed')
})

it('leaves off one that hung in something it began, unless achat went on for a while', async () => {
  const [stuck, page] = [await running().then(hangs), pages.at(-1)!]
  stuck() // before three seconds were over
  const next = start({hung: true})
  next.extensions.follow(ROOM, [one()])
  await settle()
  expect(next.state()).toBe('stuck')
  page.dispose()
  vi.useFakeTimers({toFake: ['setTimeout']})
  await next.extensions.turnOn(ROOM, one(), 'good')
  await vi.waitFor(() => expect(next.state()).toBe('on'))
  expect(localStorage.getItem(NOTE)).toContain('links')
  await vi.advanceTimersByTimeAsync(3000)
  expect(localStorage.getItem(NOTE)).toBeNull()
})

it('goes on watching one that was switched off and on again while it loaded', async () => {
  const loads: (() => void)[] = []
  for (let i = 0; i < 2; i++) load.mockImplementationOnce(() => new Promise(resolve => loads.push(() => resolve({default: programs.good as never}))))
  const {extensions} = start()
  extensions.follow(ROOM, [one()])
  await extensions.turnOn(ROOM, one(), 'good')
  extensions.turnOff(ROOM, one())
  await extensions.turnOn(ROOM, one(), 'good')
  loads[0]()
  await settle()
  expect(noted()).toHaveLength(1)
  loads[1]()
  await settle()
  expect(noted()).toEqual([])
})

it('leaves no note when achat is put away or ends while one loads, nor starts it then', async () => {
  await running()
  const dispose = () => pages.at(-1)!.dispose()
  for (const ends of [() => void dispatchEvent(new Event('pagehide')), dispose]) {
    const page = start()
    const runs = vi.fn(linking())
    programs.good = runs
    page.extensions.follow(ROOM, [one()])
    expect(localStorage.getItem(NOTE)).not.toBeNull()
    ends()
    expect(localStorage.getItem(NOTE)).toBeNull()
    await settle()
    expect(noted()).toEqual([])
    // Put away, it may go on. Another tab or engine may have the place of one that ended.
    if (ends === dispose) expect(runs).not.toHaveBeenCalled()
  }
})

it('neither starts nor keeps one that was being turned on when achat ended', async () => {
  const page = start()
  page.extensions.follow(ROOM, [one()])
  const turning = page.extensions.turnOn(ROOM, one(), 'good')
  page.extensions.dispose()
  await expect(turning).rejects.toThrow('closed')
  await settle()
  expect(load).not.toHaveBeenCalled()
  expect([kept.size, localStorage.length]).toEqual([0, 0])
  // Nor one that was approved just before.
  const {extensions} = await running()
  load.mockClear()
  extensions.dispose()
  extensions.follow(ROOM, [one()])
  await settle()
  expect(load).not.toHaveBeenCalled()
})

it('stops one that’s turned off even if its code can’t be deleted', async () => {
  const {extensions, links} = await running()
  vi.stubGlobal('caches', {open: async () => { throw new Error('broken') }})
  extensions.turnOff(ROOM, one())
  expect(links()).toBe(0)
  await settle()
})

it('knows when the server has other code for the same message, also after it was turned off', async () => {
  const {extensions} = await running()
  const swapped = (source: string, extension = one()) => extensions.isSwapped(ROOM, extension, source)
  expect([await swapped('good'), await swapped('better')]).toEqual([false, true])
  extensions.turnOff(ROOM, one())
  expect([await swapped('good'), await swapped('better')]).toEqual([false, true])
  expect(await swapped('better', one('$2')), 'which is a new version').toBe(false)
  extensions.turnOff(ROOM, one('$2'))
  expect(await swapped('better', one('$2')), 'never turned on').toBe(false)
})

type Points = {actionsFacet: typeof actionsFacet}
const wave = {about: 'openRoom' as const, id: 'wave', label: 'Wave', keys: 'Mod+Y', run: () => {}}
const placeWith = (sendText: () => Promise<void>) => ({chat: {sendText, messages: () => [], reactions: {}, people: {}}, open: () => {}, show: () => {}, write: () => {}, compose: () => {}, roomId: ROOM, threadId: null}) as unknown as Place<'openRoom'>

it('sends only words, only while it’s on, and says so when that fails even if the extension doesn’t wait', async () => {
  const said: unknown[] = ['hello', undefined, ' ']
  programs.good = (points: Points) => points.actionsFacet.of({...wave, run: ({chat, roomId}: Place<'openRoom'>) => { said.forEach(body => void chat.sendText(roomId, {body: body as string}).catch(() => {})) }})
  const {extensions} = await running()
  const runtime = extensions.layers
  const [given] = runtime.read(actionsFacet, ROOM) as readonly OpenRoomAction[]
  const sendText = vi.fn(async () => {})
  await given.run(placeWith(sendText))
  expect(sendText.mock.calls).toEqual([[ROOM, {body: 'hello'}]])
  await expect(given.run(placeWith(async () => { throw new Error('No connection') }))).rejects.toThrow('No connection')
  extensions.turnOff(ROOM, one())
  await given.run(placeWith(sendText))
  expect(sendText).toHaveBeenCalledTimes(1)
})

it('says whose shortcut it was that failed, and knows at the next start which one never came back', async () => {
  let seen: string[] = []
  programs.good = (points: Points) => points.actionsFacet.of({about: 'openRoom', id: 'wave', label: 'Wave', keys: 'Mod+Y', run: () => {
    seen = noted()
    return Promise.reject(new Error('oops'))
  }})
  const {extensions: {layers: runtime}} = await running()
  await expect((runtime.read(actionsFacet, ROOM)[0] as OpenRoomAction).run({} as Place<'openRoom'>)).rejects.toThrow('An extension tried this')
  expect(seen).toHaveLength(1)
  await settle()
  expect(noted()).toEqual([])
})

it('says which of a person’s own that they have on don’t run: all at first, and then those that can’t', async () => {
  const [{extensions}, told] = [start(), vi.fn()]
  const chat = standIn({ownExtensions: {list: () => undefined}, roomExtensions: {}})
  const waiting = ({contributed}: typeof extensions, roomId = ROOM) => contributed.waiting(roomId)
  expect(waiting(extensions)).toEqual([])
  await extensions.own.put({name: 'One', source: 'good', rooms: null}, 'one')
  await extensions.own.put({name: 'Two', source: 'better', rooms: [ROOM]}, 'two')
  await settle()
  expect(waiting(extensions)).toEqual([])
  expect(extensions.contributed.read(textLinksFacet, ROOM).map(extensions.contributed.broughtBy)).toEqual([['own two']]) // both have the same id
  const next = start().extensions
  expect([waiting(next), waiting(next, OTHER)], 'they haven’t begun').toEqual([['own one', 'own two'], ['own one']])
  next.connect(chat)
  await vi.waitFor(() => expect(waiting(next)).toEqual([]))
  expect(waiting(start({safe: true}).extensions)).toEqual(['own one', 'own two'])
  delete programs.good
  const broken = start().extensions
  broken.connect(chat)
  await vi.waitFor(() => expect(broken.own.state('one').kind).toBe('failed'))
  expect(waiting(broken)).toEqual(['own one'])
  broken.contributed.subscribe(told)
  broken.own.turnOff('one')
  expect([waiting(broken), told.mock.calls.length > 0], 'off is what they want').toEqual([[], true])
})

it('leaves one off that held up all of achat and then couldn’t be started, or each start would', async () => {
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const first = start()
  const turnOn = (page: typeof first) => page.extensions.turnOn(ROOM, one(), 'good')
  first.extensions.follow(ROOM, [one()])
  const usual = load.getMockImplementation()!
  load.mockImplementation(async () => {
    now += 2000
    throw new RangeError('Maximum call stack size exceeded.')
  })
  await turnOn(first)
  await vi.waitFor(() => expect(first.extensions.state(ROOM, one()).kind).toBe('failed'))
  load.mockImplementation(async () => {
    now += 49_000
    throw new RangeError('Maximum call stack size exceeded.')
  })
  const second = start()
  second.extensions.follow(ROOM, [one()])
  await vi.waitFor(() => expect(second.extensions.state(ROOM, one()).kind).toBe('stuck'))
  load.mockClear()
  const third = start()
  third.extensions.follow(ROOM, [one()])
  await settle()
  expect([third.extensions.state(ROOM, one()).kind, load.mock.calls.length]).toEqual(['stuck', 0])
  load.mockImplementation(usual)
})

it.each([
  ['the page was hidden meanwhile', new RangeError('Maximum call stack size exceeded.'), () => document.dispatchEvent(new Event('visibilitychange'))],
  ['its file couldn’t be had', new TypeError('Failed to fetch dynamically imported module: /extension/x.js'), () => {}],
  ['that’s so in Safari', new TypeError('Importing a module script failed.'), () => {}],
])('doesn’t say that achat got stuck in it if %s, however long that took', async (_, error, happens) => {
  let now = 0
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  const usual = load.getMockImplementation()!
  load.mockImplementation(async () => {
    now += 3_600_000
    happens()
    throw error
  })
  const {extensions} = start()
  extensions.follow(ROOM, [one()])
  await extensions.turnOn(ROOM, one(), 'good')
  await vi.waitFor(() => expect(extensions.state(ROOM, one()).kind).toBe('failed'))
  load.mockImplementation(usual)
})

it('keeps the code of one that achat got stuck in, because the server may have lost it by then', async () => {
  const first = start()
  first.extensions.follow(ROOM, [one()])
  await first.extensions.turnOn(ROOM, one(), 'good')
  await vi.waitFor(() => expect(first.extensions.state(ROOM, one()).kind).toBe('on'))
  localStorage.setItem(NOTE, JSON.stringify({running: [first.extensions.own.keyOf(first.extensions.own.ofRooms.idOf(ROOM, one()))], started: []}))
  const second = start({hung: true})
  second.extensions.follow(ROOM, [one()])
  await settle()
  expect([second.extensions.state(ROOM, one()).kind, [...kept.values()]]).toEqual(['stuck', ['good']])
})
