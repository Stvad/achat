// @vitest-environment node
import fc from 'fast-check'
import {afterEach, beforeEach, expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {askForNewestMembers} from './memberList'

// Somebody comes and goes, the engine syncs all the time, one after the other, and asks for the members of two rooms now and then. Each request and each answer takes a
// while. What's checked is what the engine needs: a list is never older than what a sync has said by then.

const ROOMS = ['!one:x', '!two:x']
const takes = fc.oneof(fc.constant(0), fc.integer({min: 1, max: 4000}))
const list = fc.record({kind: fc.constant('list' as const), after: takes, room: fc.constantFrom(...ROOMS), there: takes, back: takes, body: takes})
/** No more than it takes until achat gives up on a room where somebody comes or goes all the time. */
const MOST_CHANGES = 4
const change = fc.record({kind: fc.constant('change' as const), after: takes, room: fc.constantFrom(...ROOMS), isLeftOut: fc.boolean()})

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

fuzz('a list of members is never older than what a sync has said', 200, fc.asyncProperty(fc.array(fc.oneof({weight: 2, arbitrary: change}, list), {minLength: 2, maxLength: 12}).filter(story => ROOMS.every(room => story.filter(event => event.kind === 'change' && event.room === room).length <= MOST_CHANGES)), fc.array(fc.record({back: takes, body: takes}), {minLength: 30, maxLength: 30}), async (story, syncs) => {
  const sleep = (ms: number) => new Promise<void>(resolve => { setTimeout(resolve, ms) })
  const onServer = new Map(ROOMS.map(room => [room, 0]))
  const heard = new Map(ROOMS.map(room => [room, 0]))
  const older: string[] = []
  let [open, isOver] = [0, false]
  const slowly = (text: string, ms: number) => new Response(new ReadableStream({start: async controller => {
    await sleep(ms)
    controller.enqueue(new TextEncoder().encode(text))
    controller.close()
  }}))
  let told = new Map(onServer)
  /** Where the next sync only says that it leaves something out. */
  const leftOut = new Set<string>()
  let news = Promise.withResolvers<void>()
  const server = (async (input, init) => {
    const url = String(input instanceof Request ? input.url : input)
    if (url.endsWith('/sync')) {
      const {back, body} = JSON.parse(init!.body as string) as (typeof syncs)[number]
      while (!isOver && ROOMS.every(room => told.get(room) === onServer.get(room))) await news.promise
      const rooms = Object.fromEntries(ROOMS.filter(room => told.get(room) !== onServer.get(room)).map(room => [room, {...(leftOut.delete(room) ? {limited: true, timeline: []} : {timeline: [{type: 'm.room.member'}]}), is: onServer.get(room)}]))
      told = new Map(onServer)
      await sleep(back)
      return slowly(JSON.stringify({rooms}), body)
    }
    const {there, back, body, room} = JSON.parse(init!.body as string) as Extract<(typeof story)[number], {kind: 'list'}>
    await sleep(there)
    const is = onServer.get(room)
    await sleep(back)
    return slowly(String(is), body)
  }) as typeof fetch
  const ask = askForNewestMembers(server)
  void (async () => {
    for (const how of syncs) {
      if (isOver) return
      const {rooms} = await (await ask('https://x.example/sync', {method: 'POST', body: JSON.stringify(how)})).json() as {rooms: Record<string, {is: number}>}
      Object.entries(rooms).forEach(([room, {is}]) => heard.set(room, Math.max(heard.get(room)!, is)))
    }
  })()
  for (const event of story) {
    await vi.advanceTimersByTimeAsync(event.after)
    if (event.kind === 'change') {
      onServer.set(event.room, onServer.get(event.room)! + 1)
      if (event.isLeftOut) leftOut.add(event.room)
      news.resolve()
      news = Promise.withResolvers()
    } else {
      open++
      void ask(`https://x.example/rooms/${encodeURIComponent(event.room)}/members`, {method: 'POST', body: JSON.stringify(event)}).then(async answer => {
        if (Number(await answer.text()) < heard.get(event.room)!) older.push(event.room)
        open--
      })
    }
  }
  await vi.advanceTimersByTimeAsync(100_000)
  isOver = true
  news.resolve()
  await vi.advanceTimersByTimeAsync(100)
  expect({open, older}).toEqual({open: 0, older: []})
}))
