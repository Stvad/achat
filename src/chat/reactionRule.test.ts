import {expect, it, vi} from 'vitest'
import {RULE} from './reactionRule'
import {createServer, ME, muted} from './reactionRule.testing'

const [ROOM, QUIET, QUIETER] = ['!room:x', '!quiet:x', '!quieter:x']
const ids = ({own}: ReturnType<typeof createServer>) => own.map(({rule_id: id}) => id)

it('has reactions to one’s own messages notify, but not those to others’ or in muted rooms, and then writes nothing more', async () => {
  const server = createServer([muted(QUIET), muted(QUIETER)])
  const device = server.device()
  expect(device.isOn()).toBeNull()
  await device.keep()
  expect([ROOM, QUIET, QUIETER].map(room => server.notifies(room))).toEqual([true, false, false])
  expect(server.notifies(ROOM, '@ann:x')).toBe(false)
  expect([ids(server), device.isOn()]).toEqual([[QUIET, QUIETER, RULE], true])
  const {writes} = server
  await device.keep()
  await server.device().keep()
  expect(server.writes).toBe(writes)
})

it('says nothing until muted rooms come first, also if that breaks off halfway', async () => {
  const server = createServer([muted(QUIET), muted(QUIETER)])
  const device = server.device()
  for (let requests = 1; requests < 20; requests++) {
    let left = requests
    server.wait = async () => { if (left-- <= 0) throw new Error('no connection') }
    await device.keep().catch(() => {})
    expect([QUIET, QUIETER].map(room => server.notifies(room)), `${requests}`).toEqual([false, false])
  }
  expect(server.notifies(ROOM)).toBe(true)
})

it('stays off for all devices once somebody turned it off, until they turn it on again', async () => {
  const server = createServer()
  const [phone, tablet] = [server.device(), server.device()]
  await phone.keep()
  await tablet.keep()
  await phone.set(false)
  expect([server.notifies(ROOM), phone.isOn()]).toEqual([false, false])
  tablet.emit({type: 'notification_settings_changed'})
  await vi.waitFor(() => expect(tablet.isOn()).toBe(false))
  await tablet.keep()
  await tablet.leave()
  expect(server.notifies(ROOM)).toBe(false)
  expect(ids(server), 'or nobody would know of the choice').toEqual([RULE])
  await tablet.set(true)
  expect(server.notifies(ROOM)).toBe(true)
})

it('remembers that it’s off, also for who never had it on', async () => {
  const server = createServer()
  await server.device().set(false)
  await server.device().keep()
  expect(server.notifies(ROOM)).toBe(false)
})

it('is silent once nobody wants notifications any more, and comes back with them', async () => {
  const server = createServer()
  const device = server.device()
  await device.leave()
  expect([server.writes, device.isOn()]).toEqual([0, null])
  await device.keep()
  await device.leave()
  expect([server.notifies(ROOM), device.isOn()]).toEqual([false, null])
  await device.keep()
  expect([server.notifies(ROOM), device.isOn()]).toEqual([true, true])
})

it('keeps the choice of who turns it off just when the last device leaves', async () => {
  const server = createServer()
  const [phone, tablet] = [server.device(), server.device()]
  await phone.keep()
  let requests = 0
  server.wait = async () => { if (++requests === 2) server.own = server.own.map(rule => ({...rule, enabled: false})) } // once the phone has read it
  await phone.leave()
  await tablet.keep()
  expect(server.notifies(ROOM)).toBe(false)
})

it('says whether it’s on as soon as somebody asks, also on a device that never sets it up', async () => {
  const server = createServer()
  await server.device().keep()
  const other = server.device()
  expect(other.isOn()).toBeNull()
  await vi.waitFor(() => expect(other.isOn()).toBe(true))
  expect(other.changed).toHaveBeenCalledOnce()
})

it('puts right what another version of achat wrote, and leaves its switch', async () => {
  for (const enabled of [true, false]) {
    const server = createServer([{rule_id: RULE, enabled, actions: ['notify'], conditions: [{kind: 'event_match', key: 'type', pattern: 'm.reaction'}]}])
    await server.device().keep()
    expect([server.notifies(ROOM), server.notifies(ROOM, '@ann:x')]).toEqual([enabled, false])
  }
})

it('leaves every other rule as it was, in the same order: one can be an exception to the next', async () => {
  const boss = {rule_id: 'boss', enabled: true, default: false, actions: ['notify', {set_tweak: 'highlight'}], conditions: [{kind: 'event_match', key: 'sender', pattern: '@boss:x'}]}
  const others = [boss, muted(QUIET), muted(QUIETER)]
  const server = createServer(others)
  await server.device().keep()
  expect(server.own.slice(0, 3)).toEqual(others)
  expect(ids(server)[3]).toBe(RULE)
  // One that's off can be turned on again later.
  const withOff = [{...boss, enabled: false}, muted(QUIET)]
  for (const keepsSwitch of [true, false]) {
    const another = createServer(withOff, {keepsSwitch})
    await another.device().keep()
    expect(another.own.slice(0, 2)).toEqual(withOff)
  }
})

it('doesn’t write anything if the server’s answer makes no sense', async () => {
  for (const answer of [null, {}, {global: null}, {global: {override: 'none'}}]) {
    const server = createServer()
    server.content = () => answer as never
    const device = server.device()
    await expect(device.keep()).rejects.toThrow('makes no sense')
    expect([server.writes, device.isOn()]).toEqual([0, null])
  }
})

it('takes the server’s fields in any order', async () => {
  const server = createServer()
  await server.device().keep()
  const {writes} = server
  server.own = server.own.map(rule => ({...rule, conditions: rule.conditions!.map(one => Object.fromEntries(Object.entries(one).reverse()))}))
  await server.device().keep()
  expect(server.writes).toBe(writes)
  expect(server.notifies(ROOM, ME)).toBe(true)
})
