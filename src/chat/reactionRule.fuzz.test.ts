import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '../fuzz.testing'
import {createServer, muted} from './reactionRule.testing'

const ROOMS = ['!a:x', '!b:x', '!c:x', '!d:x']
const act = fc.oneof(
  fc.record({kind: fc.constant('keep' as const), device: fc.nat(2)}),
  fc.record({kind: fc.constant('set' as const), device: fc.nat(2), on: fc.boolean()}),
  fc.record({kind: fc.constant('leave' as const), device: fc.nat(2)}),
  // As every app does it: the newest comes first.
  fc.record({kind: fc.constant('mute' as const), room: fc.constantFrom(...ROOMS)}),
)

fuzz('several devices at once, with rooms being muted meanwhile, end up with one answer, and no muted room notifies', 300, fc.asyncProperty(
  fc.uniqueArray(fc.constantFrom(...ROOMS)), fc.array(act, {maxLength: 8}), fc.scheduler(), async (before, acts, scheduler) => {
    const server = createServer(before.map(muted))
    const silent = new Set(before)
    server.wait = () => scheduler.schedule(Promise.resolve())
    const devices = [0, 1, 2].map(() => server.device())
    const running = acts.map(async each => {
      if (each.kind === 'keep') return devices[each.device].keep()
      if (each.kind === 'leave') return devices[each.device].leave()
      if (each.kind === 'set') return devices[each.device].set(each.on)
      await server.wait()
      silent.add(each.room)
      server.put(muted(each.room))
    })
    await scheduler.waitFor(Promise.all(running))
    await scheduler.waitFor(devices[1].keep()) // whoever left can have come last
    const heard = ROOMS.map(room => server.notifies(room))
    for (const [i, room] of ROOMS.entries()) if (silent.has(room)) expect(heard[i], room).toBe(false)
    const others = heard.filter((_, i) => !silent.has(ROOMS[i]))
    expect(new Set(others).size).toBeLessThanOrEqual(1)
    if (acts.every(each => each.kind !== 'set' || each.on)) expect(others).toEqual(others.map(() => true))
    if (acts.some(({kind}) => kind === 'set') && acts.every(each => each.kind !== 'set' || !each.on)) expect(others, 'a device that only puts things right doesn’t turn it on again').toEqual(others.map(() => false))
    const {writes} = server
    await scheduler.waitFor(devices[0].keep())
    expect(server.writes).toBe(writes)
  }))
