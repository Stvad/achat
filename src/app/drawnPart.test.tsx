import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {Message} from '@/chat/api'
import {AT_FIRST, useDrawnPart} from './drawnPart'

let root: Root
let now: ReturnType<typeof useDrawnPart>
const Room = ({all}: {all: readonly Message[]}) => {
  now = useDrawnPart(all)
  return null
}
const messages = (from: number, to: number) => Array.from({length: to - from}, (_, i) => ({id: `${from + i}`, eventId: `$${from + i}`}) as Message)
const show = (all: readonly Message[]) => act(async () => root.render(<Room all={all} />))
const range = () => [now.part[0]?.id, now.part.at(-1)?.id]

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  root = createRoot(document.createElement('div'))
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.unstubAllGlobals()
})

it('begins with the newest, and keeps them when others come', async () => {
  await show(messages(0, 1000))
  expect(range()).toEqual([`${1000 - AT_FIRST}`, '999'])
  expect(now.rest.length).toBeGreaterThan(0)
  await show(messages(0, 1100))
  expect(range()).toEqual([`${1000 - AT_FIRST}`, '1099'])
})

it('gives the same list of the rest until something in it changes', async () => {
  const all = messages(0, 1000)
  await show(all)
  const {rest} = now
  await show([...all, ...messages(1000, 1001)])
  expect(now.rest).toBe(rest)
  await show([{...all[0], body: 'edited'}, ...all.slice(1)])
  expect(now.rest[0].body).toBe('edited')
})

it('fills up while the first ones load, and then leaves out what’s loaded without anyone looking', async () => {
  await show([])
  await show(messages(990, 1000))
  expect(range()).toEqual(['990', '999'])
  await show(messages(950, 1000))
  expect(range()).toEqual(['950', '999'])
  await show(messages(0, 1000))
  expect(range()).toEqual([`${1000 - AT_FIRST}`, '999'])
})

it('goes further back when someone scrolls up, also to what has yet to load', async () => {
  await show(messages(900, 1000))
  await act(async () => now.drawMore())
  expect(range()).toEqual(['900', '999'])
  expect(now.rest).toEqual([])
  await act(async () => now.drawMore())
  await show(messages(880, 1000))
  expect(range()).toEqual(['880', '999'])
})

it('goes back to a message, by either of its ids, with some before it', async () => {
  for (const id of ['500', '$400']) {
    await show(messages(0, 1000))
    await act(async () => now.drawBackTo(id))
    expect(Number(now.part[0].id)).toBeLessThan(Number(id.replace('$', '')) - 10)
    expect(now.rest.length).toBeGreaterThan(0)
  }
})

it('goes back to it once it’s loaded', async () => {
  await show(messages(900, 1000))
  await act(async () => now.drawBackTo('$500'))
  await show(messages(300, 1000))
  expect(now.part.some(({eventId}) => eventId === '$500')).toBe(true)
})

it('still goes back to it when someone scrolls up meanwhile', async () => {
  await show(messages(900, 1000))
  await act(async () => now.drawBackTo('$500'))
  await act(async () => now.drawMore())
  await show(messages(300, 1000))
  expect(now.part.some(({eventId}) => eventId === '$500')).toBe(true)
})

it('keeps its beginning when the first message is deleted', async () => {
  await show(messages(0, 1000))
  const first = Number(now.part[0].id)
  await show(messages(0, 1100).filter(({id}) => id !== `${first}`))
  expect(range()).toEqual([`${first + 1}`, '1099'])
})

it('begins again with the newest when the list starts over', async () => {
  await show(messages(0, 1000))
  await act(async () => now.drawBackTo('100'))
  await show(messages(5000, 5400))
  expect(range()).toEqual([`${5400 - AT_FIRST}`, '5399'])
})

it('doesn’t go back to an old wish when the list starts over and loads it again', async () => {
  await show(messages(0, 1000))
  await act(async () => now.drawBackTo('$100'))
  await act(async () => now.drawMore())
  await show(messages(5000, 5040))
  await show(messages(0, 5040))
  expect(range()).toEqual([`${5040 - AT_FIRST}`, '5039'])
})

it('goes back to what was wished for just before the list started over with it', async () => {
  await show(messages(5000, 5400))
  await act(async () => now.drawBackTo('$100'))
  await show(messages(0, 1000))
  expect(now.part.some(({eventId}) => eventId === '$100')).toBe(true)
})
