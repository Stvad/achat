import {describe, expect, it} from 'vitest'
import type {TimelineItemView} from '@/engine/generated/protocol'
import {fakeEngine, item} from './engine.testing'
import {createHistory, createNames, join} from './history'
import type {Timeline} from './timeline'

const ids = (items: readonly TimelineItemView[]) => items.map(({event_id}) => event_id)

it('gives a message one name for good, whichever timeline it’s in and before the server knows it', () => {
  const nameOf = createNames()
  const sending = nameOf('newest', item('4', {event_id: null}))
  expect(nameOf('newest', item('4', {event_id: '$a'}))).toBe(sending)
  expect(nameOf('part', item('9', {event_id: '$a'}))).toBe(sending)
  expect(nameOf('part', item('4', {event_id: '$b'}))).not.toBe(sending)
})

describe('joining an older part with the newest messages', () => {
  const part = [item('a'), item('b'), item('c')]

  it('shows only the older part while something is missing in between', () => {
    const {meets, older, newest} = join(part, [item('x')])
    expect([meets, ids(older), ids(newest)]).toEqual([false, ['$a', '$b', '$c'], []])
  })

  it('goes on with the newest messages from where they meet, each message once', () => {
    const {meets, older, newest} = join(part, [item('b'), item('c'), item('d')])
    expect([meets, ids(older), ids(newest)]).toEqual([true, ['$a'], ['$b', '$c', '$d']])
  })
})

describe('showing messages around one', () => {
  const setUp = (around: TimelineItemView[]) => {
    const newest = {name: 'newest', items: [item('y'), item('z')], reachedStart: false, load: async () => {}} as unknown as Timeline
    const {engine} = fakeEngine({timeline: {subscribe: async () => ({subscription: 2, items: around}), unsubscribe: async () => null}})
    const {api, read} = createHistory({engine, changed: async () => {}}, () => newest)
    return {api, shown: () => ids(read('!r:x').items.map(([, item]) => item)), nameOf: (eventId: string) => read('!r:x').items.find(([, item]) => item.event_id === eventId)?.[0]}
  }

  it('changes nothing when it’s already there', async () => {
    const history = setUp([])
    expect(await history.api.showAround('!r:x', '$z')).toBe(history.nameOf('$z'))
    expect(history.api.hasNewer('!r:x')).toBe(false)
  })

  it('goes there, and back to the newest', async () => {
    const history = setUp([item('a'), item('b')])
    expect(await history.api.showAround('!r:x', '$a')).toBe(history.nameOf('$a'))
    expect(history.shown()).toEqual(['$a', '$b'])
    expect(history.api.hasNewer('!r:x')).toBe(true)
    history.api.showNewest('!r:x')
    expect(history.shown()).toEqual(['$y', '$z'])
  })

  it('doesn’t go there any more when the newest were asked for meanwhile', async () => {
    const history = setUp([item('a')])
    const going = history.api.showAround('!r:x', '$a')
    history.api.showNewest('!r:x')
    await expect(going).rejects.toThrow()
    expect(history.shown()).toEqual(['$y', '$z'])
  })

  it('stays where it was when the message can’t be shown', async () => {
    const history = setUp([item('a')])
    await expect(history.api.showAround('!r:x', '$gone')).rejects.toThrow('isn’t there')
    expect(history.shown()).toEqual(['$y', '$z'])
  })
})
