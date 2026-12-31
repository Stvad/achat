import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {openKept, rememberRooms, type KnownLook, type KnownRoom} from './messagePush'

const kept = new Map<string, Response>()
beforeEach(() => {
  kept.clear()
  vi.stubGlobal('caches', {open: async () => ({put: async (path: string, value: Response) => void kept.set(path, value), match: async (path: string) => kept.get(path)?.clone(), delete: async (path: string) => kept.delete(path)})})
})
afterEach(() => void vi.unstubAllGlobals())
const room = (looks: Record<string, KnownLook>, id = '!a:x'): KnownRoom => ({id, name: 'Dinner', personId: null, encrypted: true, look: Object.values(looks).at(0) ?? null, looks})
const rooms = async () => await kept.get('/rooms')!.clone().json() as Record<string, {look?: KnownLook; looks?: object}>

it('keeps how rooms look for the service worker, and by extension for the next time', async () => {
  const looks = {one: {show: 'name', title: 'Lake', sign: 'L'} as const}
  await rememberRooms(openKept(), '@me:x', async () => [room(looks), room({}, '!b:x')])
  expect(await kept.get('/me')!.clone().json()).toEqual({id: '@me:x'})
  expect(await rooms()).toEqual({'!a:x': {name: 'Dinner', person: null, encrypted: true, look: {show: 'name', title: 'Lake'}, looks}, '!b:x': {name: 'Dinner', person: null, encrypted: true}})
  await rememberRooms(openKept(), '@me:x', async before => {
    expect(await before()).toEqual({'!a:x': looks})
    return []
  })
})

it('goes on without what was kept if that’s broken', async () => {
  kept.set('/rooms', new Response('{'))
  await rememberRooms(openKept(), '@me:x', async before => [room(await before() as Record<string, KnownLook>)])
  expect(Object.keys(await rooms())).toEqual(['!a:x'])
})

it('loses nothing that’s wanted when it’s told twice at once, nor after one that failed', async () => {
  let go: (() => void) | undefined
  const first = rememberRooms(openKept(), '@me:x', async () => {
    await new Promise<void>(resolve => { go = resolve })
    return [room({one: {show: 'nothing'}})]
  })
  const failing = rememberRooms(openKept(), '@me:x', async () => { throw new Error('no') })
  const last = rememberRooms(openKept(), '@me:x', async before => [room((await before())['!a:x'] as Record<string, KnownLook>)])
  await vi.waitFor(() => expect(go).toBeDefined())
  go!()
  await expect(failing).rejects.toThrow('no')
  await Promise.all([first, last])
  expect((await rooms())['!a:x'].look).toEqual({show: 'nothing'})
})

it('keeps the notes about notifications for the same person, and not for the next one', async () => {
  const notes = ['/taps', '/texts', '/pushes']
  await rememberRooms(openKept(), '@me:x', async () => [])
  notes.forEach(path => kept.set(path, Response.json([])))
  await rememberRooms(openKept(), '@me:x', async () => [])
  expect([...kept.keys()]).toEqual(expect.arrayContaining(notes))
  await rememberRooms(openKept(), '@you:x', async () => [])
  expect([...kept.keys()].toSorted()).toEqual(['/me', '/rooms', '/show'])
})

it('has notifications carry their address on iPhones and iPads, also on one that says it’s a Mac', async () => {
  const noted = async (userAgent: string, platform: string, maxTouchPoints: number) => {
    vi.stubGlobal('navigator', {userAgent, platform, maxTouchPoints})
    await rememberRooms(openKept(), '@me:x', async () => [])
    return (await kept.get('/show')!.clone().json() as {opensAddress?: boolean}).opensAddress ?? false
  }
  expect(await noted('iPhone', 'iPhone', 5)).toBe(true)
  expect(await noted('Macintosh', 'MacIntel', 5)).toBe(true)
  expect(await noted('Macintosh', 'MacIntel', 0)).toBe(false)
  expect(await noted('Linux; Android 16', 'Linux armv81', 5)).toBe(false)
})

it('leaves whose key counts in a room, keeps that while it isn’t known, and takes it away once it’s nobody’s', async () => {
  const bridge = {bot: '@bot:y', key: 'k', isOfTwo: true}
  const left = async () => (await rooms())['!a:x'] as {bridge?: object}
  const tell = (given: Partial<KnownRoom>) => rememberRooms(openKept(), '@me:x', async () => [{...room({}), ...given}])
  await tell({bridge})
  expect((await left()).bridge).toEqual(bridge)
  await tell({})
  expect((await left()).bridge, 'such as while achat starts').toEqual(bridge)
  await tell({bridge: null})
  expect(await left()).not.toHaveProperty('bridge')
  await tell({})
  expect(await left()).not.toHaveProperty('bridge')
})
