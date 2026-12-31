import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {createPictureKeeper} from './notificationPictures'

// Rooms change, pictures take long or can't be had, and somebody comes back to achat or signs out, all in any order.

const ROOMS = 8
const at = fc.nat(ROOMS - 1)
const step = fc.oneof(
  {weight: 4, arbitrary: fc.record({act: fc.constant('picture' as const), at, to: fc.constantFrom(null, 'a', 'b')})},
  {weight: 2, arbitrary: fc.record({act: fc.constant('name' as const), at, to: fc.constantFrom('Ann', 'Bob')})},
  {weight: 1, arbitrary: fc.record({act: fc.constant('sign' as const), at, to: fc.constantFrom(undefined, '🎁')})},
  {weight: 2, arbitrary: fc.record({act: fc.constant('come or go' as const), at})},
  {weight: 3, arbitrary: fc.record({act: fc.constant('breaks' as const), at, isBroken: fc.boolean()})},
  {weight: 3, arbitrary: fc.record({act: fc.constant('return' as const)})},
  {weight: 1, arbitrary: fc.record({act: fc.constant('sign out' as const)})},
  {weight: 4, arbitrary: fc.record({act: fc.constant('wait' as const), ms: fc.constantFrom(1, 50, 500, 25_000)})},
)

fuzz('each room has its own picture in the end, and nothing of one that’s gone', 200, fc.asyncProperty(
  fc.array(step, {minLength: 5, maxLength: 40}), fc.array(fc.constantFrom(0, 10, 200, Infinity), {minLength: 1, maxLength: 6}), async (steps, delays) => {
    vi.useFakeTimers()
    try {
      const rooms = Array.from({length: ROOMS}, (_, i) => ({id: `!${i}:x`, name: 'Ann', direct: false, personId: null, picture: null as string | null, lastActivity: i, sign: undefined as string | undefined, isThere: true}))
      const broken = new Set<number>()
      let place = new Map<string, {icon: string}>()
      const open = async () => {
        const mine = place
        return {
          keys: async () => [...mine.keys()],
          match: async (path: string) => mine.has(path) ? Response.json(mine.get(path)) : undefined,
          put: async (path: string, answer: Response) => void mine.set(path, await answer.json() as {icon: string}),
          delete: async (path: string) => mine.delete(path),
        }
      }
      let [asked, isWell] = [0, false]
      const keeper = createPictureKeeper(async picture => {
        const ms = isWell ? 1 : delays[asked++ % delays.length]
        await new Promise(resolve => { if (ms < Infinity) setTimeout(resolve, ms) })
        if (!isWell && broken.has(Number(picture[0]))) throw new Error('not there')
        return picture
      }, async ({id, name, sign}, address) => `${id} ${address ?? sign ?? name}`)
      const follow = () => void keeper.follow(rooms.filter(({isThere}) => isThere).map(room => ({...room})), open())
      const kept = () => Object.fromEntries([...place].map(([path, {icon}]) => [decodeURIComponent(path).replace('/picture/', ''), icon]))
      for (const one of steps) {
        const room = 'at' in one ? rooms[one.at] : rooms[0]
        if (one.act === 'picture') room.picture = one.to && `${room.id[1]}${one.to}`
        else if (one.act === 'name') room.name = one.to
        else if (one.act === 'sign') room.sign = one.to
        else if (one.act === 'come or go') room.isThere = !room.isThere
        else if (one.act === 'breaks') broken[one.isBroken ? 'add' : 'delete'](one.at)
        else if (one.act === 'return') keeper.retry()
        else if (one.act === 'sign out') {
          place = new Map()
          keeper.forget()
        } else await vi.advanceTimersByTimeAsync(one.ms)
        follow()
        for (const [id, icon] of Object.entries(kept())) expect(icon.startsWith(`${id} `), 'never another one’s').toBe(true)
      }
      isWell = true
      await vi.advanceTimersByTimeAsync(ROOMS * 20_000)
      keeper.retry()
      follow()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(kept()).toEqual(Object.fromEntries(rooms.filter(({isThere}) => isThere).map(({id, name, sign, picture}) => [id, `${id} ${sign ?? picture ?? name}`])))
    } finally {
      vi.useRealTimers()
    }
  }))
