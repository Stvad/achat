import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {rememberRooms, type KnownLook, type KnownRoom} from './messagePush'

const kept = new Map<string, Response>()
beforeEach(() => {
  kept.clear()
  vi.stubGlobal('caches', {open: async () => ({put: async (path: string, value: Response) => void kept.set(path, value), match: async (path: string) => kept.get(path)?.clone()})})
})
afterEach(() => void vi.unstubAllGlobals())
const room = (look: KnownLook | null, isSure = true, id = '!a:x'): KnownRoom => ({id, name: 'Dinner', personId: null, encrypted: true, look, isSure})
const looks = async () => Object.fromEntries(Object.entries(await kept.get('/rooms')!.clone().json() as Record<string, {look?: KnownLook}>).map(([id, {look}]) => [id, look ?? null]))

it('keeps what an extension wanted of a room until it says something else, or is gone', async () => {
  await rememberRooms([room({show: 'name', title: 'Lake'}), room(null, true, '!b:x')])
  expect(await looks()).toEqual({'!a:x': {show: 'name', title: 'Lake'}, '!b:x': null})
  // As when achat starts, and its extensions don't run yet.
  const now = await rememberRooms([room(null, false), room(null, false, '!b:x'), room(null, false, '!new:x')])
  expect(await looks()).toEqual({'!a:x': {show: 'name', title: 'Lake'}, '!b:x': null, '!new:x': null})
  expect(now[0].look?.show).toBe('name')
  await rememberRooms([room({silent: true}, false)])
  expect((await looks())['!a:x']).toEqual({show: 'name', silent: true, title: 'Lake'})
  await rememberRooms([room(null)])
  expect((await looks())['!a:x']).toBeNull()
})

it('shows the least of what’s wanted now and was before, while one can’t say', async () => {
  for (const [before, now, least] of [['nothing', 'name', 'nothing'], ['name', 'nothing', 'nothing'], ['name', undefined, 'name'], [undefined, 'name', 'name']] as const) {
    await rememberRooms([room({show: before})])
    await rememberRooms([room({show: now}, false)])
    expect((await looks())['!a:x']?.show, `${before}, ${now}`).toBe(least)
  }
})

it('goes on without what was kept if that’s broken', async () => {
  kept.set('/rooms', new Response('{'))
  await rememberRooms([room({show: 'name'}, false)])
  expect((await looks())['!a:x']).toEqual({show: 'name'})
})

it('loses nothing that’s wanted when it’s told twice at once', async () => {
  await rememberRooms([room(null)])
  let read = () => {}
  const slow = {match: async () => { await new Promise<void>(resolve => { read = resolve }); return undefined }, put: async (path: string, value: Response) => void kept.set(path, value)}
  const quick = await caches.open('')
  vi.stubGlobal('caches', {open: vi.fn(async () => quick).mockImplementationOnce(async () => slow as unknown as Cache)})
  const both = Promise.all([rememberRooms([room(null, false)]), rememberRooms([room({show: 'nothing'})])])
  await new Promise(resolve => setTimeout(resolve, 5))
  read()
  await both
  expect((await looks())['!a:x']).toEqual({show: 'nothing'})
})
