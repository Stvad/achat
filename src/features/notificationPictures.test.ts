import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {createPictureKeeper, type Draw} from './notificationPictures'

const room = (id: string, over = {}) => ({id, name: `Room ${id}`, direct: false, personId: null, picture: null as string | null, lastActivity: 1, ...over})
let kept: Map<string, {icon: string}>
const cacheOf = (own: typeof kept) => ({
  keys: async () => [...own.keys()].map(path => ({url: `https://achat.example${path}`})),
  match: async (path: string) => own.get(path) && Response.json(own.get(path)),
  put: async (path: string, response: Response) => void own.set(path, await response.json()),
  delete: async (path: string) => own.delete(path),
}) as unknown as Cache
const open = vi.fn(async () => cacheOf(kept))
const draw = vi.fn<Draw>()
const urlOf = vi.fn<(picture: string) => Promise<string>>()
const works = () => urlOf.mockImplementation(async picture => `blob:${picture}`)
const icons = () => Object.fromEntries([...kept].map(([path, {icon}]) => [decodeURIComponent(path).replace('/picture/', ''), icon]))
let keeper: ReturnType<typeof createPictureKeeper>

beforeEach(() => {
  vi.resetAllMocks()
  kept = new Map()
  open.mockImplementation(async () => cacheOf(kept))
  draw.mockImplementation(async ({name}, address) => `data:${address ?? name}`)
  works()
  keeper = createPictureKeeper(open, urlOf, draw)
})
afterEach(() => { vi.useRealTimers() })

it('keeps the picture of each room, its letters if it has none, and nothing without either', async () => {
  await keeper.follow([room('!a:x', {picture: 'mxc://a'}), room('!b:x'), room('!c:x', {name: '!!!'})])
  expect(icons()).toEqual({'!a:x': 'data:blob:mxc://a', '!b:x': 'data:Room !b:x'})
})

it('draws only what changed, which a new message doesn’t do, and forgets rooms that are gone', async () => {
  kept.set('/rooms', {icon: 'not a picture'})
  const same = room('!same:x', {picture: 'mxc://same'})
  await keeper.follow([same, room('!a:x', {picture: 'mxc://a'}), room('!b:x')])
  draw.mockClear()
  await keeper.follow([{...same, lastActivity: 9}, room('!a:x', {picture: 'mxc://a'}), room('!b:x')])
  expect(open).toHaveBeenCalledOnce()
  await keeper.follow([same, room('!a:x', {picture: 'mxc://new'}), room('!c:x')])
  expect(draw.mock.calls.map(([{id}]) => id), 'first what needs no picture').toEqual(['!c:x', '!a:x'])
  expect(Object.keys(icons())).toEqual(['/rooms', '!same:x', '!a:x', '!c:x'])
})

it('keeps the old picture when the new one can’t be had, takes letters without one, and tries again when asked to', async () => {
  await keeper.follow([room('!a:x', {picture: 'mxc://a'})])
  urlOf.mockRejectedValue(new Error('offline'))
  const now = [room('!a:x', {picture: 'mxc://new'}), room('!b:x', {picture: 'mxc://b'})]
  await keeper.follow(now)
  expect(icons()).toEqual({'!a:x': 'data:blob:mxc://a', '!b:x': 'data:Room !b:x'})
  await keeper.follow([now[0], {...now[1], name: 'Renamed'}])
  expect(icons()['!b:x'], 'the letters follow the name').toBe('data:Renamed')
  await keeper.follow(now)
  works()
  urlOf.mockClear()
  await keeper.follow(now)
  expect(urlOf, 'not with every message').not.toHaveBeenCalled()
  keeper.retry()
  await keeper.follow(now)
  expect(icons()).toEqual({'!a:x': 'data:blob:mxc://new', '!b:x': 'data:blob:mxc://b'})
  open.mockClear()
  keeper.retry()
  await keeper.follow(now)
  expect(open, 'there’s nothing left to try').not.toHaveBeenCalled()
})

it('doesn’t lose what changed while it was busy with something that then failed', async () => {
  const slow = Promise.withResolvers<string>()
  urlOf.mockImplementationOnce(() => slow.promise)
  const first = keeper.follow([room('!a:x', {picture: 'mxc://a'})])
  await vi.waitFor(() => expect(urlOf).toHaveBeenCalled())
  const second = keeper.follow([room('!a:x', {picture: 'mxc://new'})])
  slow.reject(new Error('it failed'))
  await Promise.all([first, second])
  expect(icons()).toEqual({'!a:x': 'data:blob:mxc://new'})
})

it('draws them again after they were deleted, into the new place', async () => {
  await keeper.follow([room('!a:x')])
  kept = new Map()
  keeper.forget()
  await keeper.follow([room('!a:x')])
  expect(icons()).toEqual({'!a:x': 'data:Room !a:x'})
})

it('goes on without a picture that never comes, and after storage failed', async () => {
  vi.useFakeTimers()
  urlOf.mockImplementationOnce(() => new Promise(() => {}))
  const now = [room('!a:x', {picture: 'mxc://a', lastActivity: 2}), room('!b:x')]
  const all = keeper.follow(now)
  await vi.advanceTimersByTimeAsync(20_000)
  await all
  expect(icons()).toEqual({'!a:x': 'data:Room !a:x', '!b:x': 'data:Room !b:x'})
  open.mockRejectedValueOnce(new Error('full'))
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  await keeper.follow([...now, room('!c:x')])
  keeper.retry()
  await keeper.follow([...now, room('!c:x')])
  expect(Object.keys(icons())).toContain('!c:x')
})

it('has enough with the rooms that are used', async () => {
  await keeper.follow(Array.from({length: 40}, (_, i) => room(`!${i}:x`, {lastActivity: i})))
  expect(kept.size).toBe(30)
  expect(kept.has('/picture/!39%3Ax')).toBe(true)
})

it('draws the sign that an extension wants there, whatever picture there is, and the picture again without one', async () => {
  draw.mockImplementation(async ({name, sign}, address) => `data:${address ?? sign ?? name}`)
  const [a, b] = [room('!a:x', {picture: 'mxc://a'}), room('!b:x', {name: '!!!'})]
  await keeper.follow([a, b])
  await keeper.follow([{...a, sign: '🎉'}, {...b, sign: 'B'}])
  expect(icons()).toEqual({'!a:x': 'data:🎉', '!b:x': 'data:B'})
  expect(urlOf).toHaveBeenCalledTimes(1)
  const drawn = draw.mock.calls.length
  await keeper.follow([a, b].map(each => ({...each, isSignSure: false})))
  expect([icons(), draw.mock.calls.length], 'while the extension can’t be asked').toEqual([{'!a:x': 'data:🎉', '!b:x': 'data:B'}, drawn])
  await keeper.follow([a, b])
  expect(icons()).toEqual({'!a:x': 'data:blob:mxc://a'})
})

it('doesn’t keep a sign for a picture that can’t be had, and draws signs before pictures that take long', async () => {
  draw.mockImplementation(async ({name, sign}, address) => `data:${address ?? sign ?? name}`)
  const [slow, a] = [room('!slow:x', {picture: 'mxc://slow', lastActivity: 9}), room('!a:x', {picture: 'mxc://a'})]
  let answer = (_: string) => {} // eslint-disable-line @typescript-eslint/no-unused-vars
  urlOf.mockImplementation(() => new Promise(resolve => { answer = resolve }))
  const drawing = keeper.follow([slow, {...a, sign: '🎁'}])
  await vi.waitFor(() => expect(icons()).toEqual({'!a:x': 'data:🎁'}))
  answer('blob:slow')
  await drawing
  urlOf.mockRejectedValue(new Error('offline'))
  await keeper.follow([slow, a])
  expect(icons()['!a:x']).toBe('data:Room !a:x')
})
