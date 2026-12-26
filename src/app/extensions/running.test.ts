import {createHash} from 'node:crypto'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {textLinksFacet} from '../extensionPoints'
import {forgetExtensions} from './approvals'
import {createExtensions} from './running'

const [ROOM, OTHER, ME] = ['!a:x', '!b:x', '@ann:x']
const NOTE = 'achat.extensions-starting'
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
const linking = (find: (text: string) => unknown = () => [{start: 0, end: 1, href: 'https://x.example/'}]) =>
  ({textLinksFacet: points}: {textLinksFacet: typeof textLinksFacet}) => points.of({id: 'links', find: find as never})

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
    links: (roomId = ROOM) => runtime.read(textLinksFacet, roomId).flatMap(({find}) => find('text')).length,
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

it('stops the old version at once and asks about the new one', async () => {
  const {extensions, state, links} = await running()
  extensions.follow(ROOM, [one('$2')])
  await settle()
  expect(state(one('$2'))).toBe('changed')
  expect(links()).toBe(0)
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
  const {runtime, links, state} = await running('picky')
  expect(links()).toBe(0)
  expect(runtime.read(textLinksFacet, ROOM)[0].find('else')).toHaveLength(1)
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
  await settle()
  expect(quick.state()).toBe('on')
  const slow = await running('slow')
  const [{find}] = slow.runtime.read(textLinksFacet, ROOM)
  find('text')
  find('text')
  expect(clock, 'not asked a second time').toBe(199 + 201)
  await settle()
  expect(slow.state()).toBe('slow')
  expect(slow.runtime.read(textLinksFacet, ROOM)).toEqual([])
  const next = start()
  next.extensions.follow(ROOM, [one()])
  await settle()
  expect(next.state()).toBe('on')
})

it('leaves off what achat got stuck with at the last start, and only that', async () => {
  await running()
  const page = start()
  page.extensions.follow(ROOM, [one()]) // and hangs: nothing after this happens
  expect(localStorage.getItem(NOTE)).toContain(ROOM)
  load.mockClear()
  const next = start({hung: true})
  next.extensions.follow(ROOM, [one()])
  await settle()
  expect(next.state()).toBe('stuck')
  expect(load).not.toHaveBeenCalled()
  await next.extensions.turnOn(ROOM, one(), 'good')
  await settle()
  expect(next.state()).toBe('on')
})

it('writes the note before the code runs, and not at all means not running', async () => {
  let noted: string | null = null
  programs = {noting: (points: never) => { noted = localStorage.getItem(NOTE); return linking()(points) }}
  await running('noting')
  expect(noted).toContain('links')
  const page = start()
  refuse(key => key === NOTE)
  load.mockClear()
  page.extensions.follow(ROOM, [one()])
  await settle()
  expect(load).not.toHaveBeenCalled()
  expect(page.state()).toBe('failed')
})

it('takes the note away once achat has gone on for a while, was put away, or ended', async () => {
  await running()
  vi.useFakeTimers()
  const noted = () => localStorage.getItem(NOTE) !== null
  for (const fine of [() => vi.advanceTimersByTime(5000), () => dispatchEvent(new Event('pagehide')), () => pages.at(-1)!.dispose()]) {
    const page = start()
    page.extensions.follow(ROOM, [one()])
    expect(noted()).toBe(true)
    fine()
    expect(noted()).toBe(false)
  }
})
