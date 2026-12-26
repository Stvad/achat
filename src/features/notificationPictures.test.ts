import {beforeEach, expect, it, vi} from 'vitest'
import {keepPictures, picturesNeeded, type Draw} from './notificationPictures'

const room = (id: string, over = {}) => ({id, name: `Room ${id}`, direct: false, personId: null, picture: null as string | null, lastActivity: 1, ...over})
const kept = new Map<string, {icon: string; source: string | null}>()
const cache = {
  keys: async () => [...kept.keys()].map(path => ({url: `https://achat.example${path}`})),
  match: async (path: string) => kept.get(path) && Response.json(kept.get(path)),
  put: async (path: string, response: Response) => void kept.set(path, await response.json()),
  delete: async (path: string) => kept.delete(path),
} as unknown as Cache
const draw = vi.fn<Draw>(async ({name}, address) => `data:${address ?? name}`)
const urlOf = vi.fn(async (picture: string) => `blob:${picture}`)
const keep = (...rooms: ReturnType<typeof room>[]) => keepPictures(cache, rooms, urlOf, draw)
const icons = () => Object.fromEntries([...kept].map(([path, {icon}]) => [decodeURIComponent(path), icon]))

beforeEach(() => {
  kept.clear()
  vi.clearAllMocks()
})

it('keeps the picture of each room, or its letters', async () => {
  expect(await keep(room('!a:x', {picture: 'mxc://a'}), room('!b:x'))).toBe(true)
  expect(icons()).toEqual({'/picture/!a:x': 'data:blob:mxc://a', '/picture/!b:x': 'data:Room !b:x'})
})

it('draws only what changed, and forgets rooms that are gone', async () => {
  kept.set('/rooms', {icon: 'not a picture', source: null})
  const same = room('!same:x', {picture: 'mxc://same'})
  await keep(same, room('!a:x', {picture: 'mxc://a'}), room('!b:x'))
  draw.mockClear()
  await keep(same, room('!a:x', {picture: 'mxc://new'}), room('!c:x', {name: 'C'}))
  expect(draw.mock.calls.map(([{id}]) => id)).toEqual(['!a:x', '!c:x'])
  expect(Object.keys(icons())).toEqual(['/rooms', '/picture/!same:x', '/picture/!a:x', '/picture/!c:x'])
})

it('keeps the old picture when the new one can’t be had, takes letters without one, and tries again', async () => {
  await keep(room('!a:x', {picture: 'mxc://a'}))
  urlOf.mockRejectedValue(new Error('offline'))
  const now = [room('!a:x', {picture: 'mxc://new'}), room('!b:x', {picture: 'mxc://b'})]
  expect(await keep(...now)).toBe(false)
  expect(icons()).toEqual({'/picture/!a:x': 'data:blob:mxc://a', '/picture/!b:x': 'data:Room !b:x'})
  urlOf.mockImplementation(async picture => `blob:${picture}`)
  expect(await keep(...now)).toBe(true)
  expect(icons()).toEqual({'/picture/!a:x': 'data:blob:mxc://new', '/picture/!b:x': 'data:blob:mxc://b'})
})

it('has enough with the rooms that are used', async () => {
  await keep(...Array.from({length: 40}, (_, i) => room(`!${i}:x`, {lastActivity: i})))
  expect(kept.size).toBe(30)
  expect(kept.has('/picture/!39%3Ax')).toBe(true)
})

it('says when there’s something to do, which a new message isn’t', () => {
  const [a, b] = [room('!a:x', {lastActivity: 1}), room('!b:x', {lastActivity: 2})]
  const before = picturesNeeded([a, b])
  expect(picturesNeeded([{...a, lastActivity: 3}, b])).toBe(before)
  expect(picturesNeeded([{...a, picture: 'mxc://a'}, b])).not.toBe(before)
  expect(picturesNeeded([{...a, name: 'Other'}, b])).not.toBe(before)
})
