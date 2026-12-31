import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {declineMessagePush, openKept, rememberRooms, showOnlyCertain, showsOnlyCertain, type KnownLook, type KnownRoom} from './messagePush'

const kept = new Map<string, Response>()
beforeEach(() => {
  kept.clear()
  vi.stubGlobal('keptForNotifications', {make: async () => ({put: async (path: string, value: Response) => void kept.set(path, value), match: async (path: string) => kept.get(path)?.clone(), delete: async (path: string) => kept.delete(path), keys: async () => [...kept.keys()]})})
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
  const notes = ['/taps', '/texts', '/pushes', '/picture/!a%3Ax']
  await rememberRooms(openKept(), '@me:x', async () => [room({one: {show: 'nothing'}})])
  notes.forEach(path => kept.set(path, Response.json([])))
  await rememberRooms(openKept(), '@me:x', async () => [room({one: {show: 'nothing'}})])
  expect([...kept.keys()]).toEqual(expect.arrayContaining(notes))
  await rememberRooms(openKept(), '@you:x', async before => {
    expect(await before(), 'what the last one’s extensions wanted').toEqual({})
    return []
  })
  expect([...kept.keys()].toSorted()).toEqual(['/me', '/rooms', '/show'])
})

it('goes on with deleting what’s the last one’s if that broke off', async () => {
  await rememberRooms(openKept(), '@me:x', async () => [])
  for (const path of ['/pushes', '/picture/!a%3Ax']) kept.set(path, Response.json([]))
  const {keptForNotifications: storage} = globalThis as unknown as {keptForNotifications: {make: typeof openKept}}
  vi.stubGlobal('keptForNotifications', {make: async () => ({...await storage.make(), delete: async (path: string) => {
    if (path.startsWith('/picture/')) throw new Error('The browser gave up.')
    return kept.delete(path)
  }})})
  await expect(rememberRooms(openKept(), '@you:x', async () => [])).rejects.toThrow('gave up')
  vi.stubGlobal('keptForNotifications', storage)
  await rememberRooms(openKept(), '@you:x', async () => [])
  expect([...kept.keys()].toSorted()).toEqual(['/me', '/rooms', '/show'])
})

it('keeps the notes if it can’t be read just then whose they are, and still knows the next one', async () => {
  const [storage, me] = [(globalThis as unknown as {keptForNotifications: {make: typeof openKept}}).keptForNotifications, '@me:x']
  await rememberRooms(openKept(), me, async () => [])
  kept.set('/pushes', Response.json([]))
  const failing = {make: async () => {
    const place = await storage.make()
    return {...place, match: async (path: string) => { if (path === '/me') throw new Error('The browser’s storage doesn’t answer.'); return place.match(path) }}
  }}
  vi.stubGlobal('keptForNotifications', failing)
  for (const who of [me, '@you:x']) await expect(rememberRooms(openKept(), who, async () => [room({})])).rejects.toThrow('doesn’t answer')
  expect([kept.has('/pushes'), await rooms()]).toEqual([true, {}])
  vi.stubGlobal('keptForNotifications', storage)
  await rememberRooms(openKept(), '@you:x', async () => [])
  expect(kept.has('/pushes')).toBe(false)
  kept.set('/pushes', Response.json([]))
  kept.set('/me', new Response('{'))
  await rememberRooms(openKept(), '@you:x', async () => [])
  expect(kept.has('/pushes'), 'broken for good: it can be anybody’s').toBe(false)
})

it('keeps what an extension wants of a room if that can’t be read just then', async () => {
  const hidden = {one: {show: 'nothing'} as const}
  await rememberRooms(openKept(), '@me:x', async () => [room(hidden)])
  const place = await openKept()
  const failing = Promise.resolve({...place, match: async (path: string) => { if (path === '/rooms') throw new Error('The browser gave up.'); return place.match(path) }})
  await expect(rememberRooms(failing, '@me:x', async before => [room((await before())['!a:x'] as Record<string, KnownLook> ?? {})])).rejects.toThrow('gave up')
  expect((await rooms())['!a:x'].looks).toEqual(hidden)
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

it('tells the service worker once only certain texts are wanted, and keeps that when notifications go off and on', async () => {
  const closed: string[] = []
  vi.stubGlobal('navigator', {userAgent: '', serviceWorker: {getRegistration: async () => ({getNotifications: async () => [{tag: '!a:x'}, {tag: 'reminder:1', data: {roomId: '!a:x'}}, {tag: 'reminder:2', data: {roomId: '!a:x', show: 'message'}}].map(one => ({...one, close: () => closed.push(one.tag)}))})}})
  const told = async () => await kept.get('/show')!.clone().json() as object
  await rememberRooms(openKept(), '@me:x', async () => [])
  expect([showsOnlyCertain(), await told()]).toEqual([false, {show: 'message'}])
  await showOnlyCertain(true)
  expect([showsOnlyCertain(), await told(), closed]).toEqual([true, {show: 'message', onlyCertain: true}, ['!a:x', 'reminder:2']])
  declineMessagePush()
  expect(showsOnlyCertain()).toBe(true)
  await showOnlyCertain(false)
  expect([showsOnlyCertain(), await told(), closed]).toEqual([false, {show: 'message'}, ['!a:x', 'reminder:2']])
})
