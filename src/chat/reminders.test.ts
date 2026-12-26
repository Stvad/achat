import {afterEach, expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import {createReminders, parseSaved} from './reminders'

const about = {roomId: '!r:x', eventId: '$a'}
const reminder = (over: object = {}) => ({id: 'one', ...about, at: 1000, ...over})

const setUp = ({content = null as unknown, state = 'plain', can_seal = true, sync = 'live', encrypted = true} = {}) => {
  const server = {content, state, can_seal, sync}
  const setSealedData = vi.fn(async ({content}: {content: unknown}) => {
    Object.assign(server, {content, state: 'sealed'})
    return null
  })
  const {engine, emit} = fakeEngine({
    account: {sealedData: async () => ({content: server.content, state: server.state, can_seal: server.can_seal}), setSealedData},
    session: {syncStatus: async () => ({state: server.sync})},
    timeline: {eventSource: async () => ({source: JSON.stringify({sender: '@b:x', content: {body: 'coming?'}}), encrypted: false, encryption: null})},
    members: {list: async () => [{user_id: '@b:x', display_name: 'Bea'}]},
  })
  const changed = vi.fn(async () => {})
  const reminders = createReminders({engine, changed, onDispose: () => {}} as unknown as ChatCore, {isEncrypted: () => encrypted})
  return {reminders, server, setSealedData, emit, changed}
}
const read = (reminders: ReturnType<typeof setUp>['reminders']) => vi.waitFor(() => {
  const list = reminders.list()
  expect(list).not.toBeNull()
  return list!
})
afterEach(() => void vi.useRealTimers())

it('keeps one reminder for each message, soonest first', async () => {
  const {reminders, server} = setUp()
  await reminders.set(about, 3000)
  await reminders.set({...about, eventId: '$b'}, 2000)
  const [, first] = reminders.list()!
  await reminders.set(about, 1000)
  expect(reminders.list()!.map(({eventId, at}) => [eventId, at])).toEqual([['$a', 1000], ['$b', 2000]])
  expect(reminders.list()![0].id, 'moving it must not make another').toBe(first.id)
  expect(server.content).toEqual({revision: 3, reminders: reminders.list()})
  await reminders.remove(first.id)
  expect(reminders.list()!.map(({eventId}) => eventId)).toEqual(['$b'])
})

it('saves nothing without the key that encrypts it, and says what to do', async () => {
  for (const locked of [{can_seal: false}, {state: 'locked', can_seal: false}, {state: 'locked'}]) {
    const {reminders, setSealedData} = setUp(locked)
    await expect(reminders.set(about, 1)).rejects.toThrow('recovery key')
    expect(setSealedData).not.toHaveBeenCalled()
    expect(reminders.list()).toBeNull()
  }
})

it('shows them once the recovery key is entered', async () => {
  const {reminders, server, emit} = setUp({state: 'locked', can_seal: false})
  expect(reminders.list()).toBeNull()
  Object.assign(server, {state: 'sealed', can_seal: true, content: {reminders: [reminder()]}})
  emit({type: 'encryption_status', status: {}})
  expect(await read(reminders)).toEqual([reminder()])
})

it('doesn’t believe a list that isn’t encrypted, because only the server can have made it', async () => {
  const {reminders} = setUp({content: {reminders: [reminder()]}, state: 'plain'})
  expect(await read(reminders)).toEqual([])
})

it('doesn’t take a list that hasn’t arrived yet for an empty one', async () => {
  const {reminders, server, emit, changed} = setUp({sync: 'syncing'})
  reminders.list()
  await vi.waitFor(() => expect(changed).toHaveBeenCalled())
  expect(reminders.list()).toBeNull()
  Object.assign(server, {sync: 'live', state: 'sealed', content: {reminders: [reminder()]}})
  emit({type: 'sync_status', state: 'live'})
  expect(await read(reminders)).toEqual([reminder()])
})

it('waits for the connection before a change, but not forever', async () => {
  vi.useFakeTimers()
  const {reminders, server, emit, setSealedData} = setUp({sync: 'syncing'})
  const saving = reminders.set(about, 5)
  await vi.advanceTimersByTimeAsync(3000)
  expect(setSealedData).not.toHaveBeenCalled()
  server.sync = 'live'
  emit({type: 'sync_status', state: 'live'})
  await saving
  expect(setSealedData).toHaveBeenCalledOnce()
  server.sync = 'offline'
  const failing = expect(reminders.set(about, 6)).rejects.toThrow('offline')
  await vi.advanceTimersByTimeAsync(10_000)
  await failing
  expect(reminders.list()![0].at).toBe(5)
})

it('takes back a change that couldn’t be saved', async () => {
  const {reminders, setSealedData} = setUp({state: 'sealed', content: {reminders: [reminder()]}})
  setSealedData.mockRejectedValue(new Error('no'))
  await expect(reminders.set(about, 2)).rejects.toThrow('no')
  await expect(reminders.remove('one')).rejects.toThrow('no')
  expect(reminders.list()).toEqual([reminder()])
})

it('says what a reminder is about, with the message’s own warning', async () => {
  expect(await setUp().reminders.message(reminder())).toEqual({id: '$a', state: 'known', senderName: 'Bea', text: 'coming?', trustIssue: {text: 'Not encrypted', level: 'warning'}})
  expect((await setUp({encrypted: false}).reminders.message(reminder())).trustIssue).toBeNull()
})

it('keeps to its own newer list until the server has it, or for a minute', async () => {
  vi.useFakeTimers()
  const {reminders, server, emit, setSealedData} = setUp({state: 'sealed', content: {revision: 4, reminders: [reminder()]}})
  setSealedData.mockResolvedValue(null) // saved, but not back with a sync yet
  await reminders.set(about, 7)
  const theirs = {revision: 5, reminders: [reminder({at: 9})]} // from a device that didn't know of the change
  const synced = async (content: object) => {
    server.content = content
    emit({type: 'account_data_changed', event_type: 'dev.achat.reminders'})
    await vi.advanceTimersByTimeAsync(0)
    return reminders.list()!.map(({at}) => at)
  }
  await reminders.set(about, 8)
  expect(await synced(theirs)).toEqual([8])
  await vi.advanceTimersByTimeAsync(60_000)
  expect(reminders.list()![0].at).toBe(9)
  await reminders.set(about, 10)
  expect(await synced({...theirs, revision: 6}), 'made after ours').toEqual([9])
})

it('leaves out what another version of achat may have written differently', () => {
  expect(parseSaved({revision: 2, reminders: [reminder(), null, 3, {}, reminder({at: '5'}), reminder({at: NaN}), reminder({roomId: ''}), reminder({eventId: 7}), {...reminder({id: 'two', at: 1}), more: 1}]}))
    .toEqual({revision: 2, reminders: [reminder({id: 'two', at: 1}), reminder()]})
  for (const odd of [null, undefined, 3, [], {}, {reminders: {}, revision: '2'}]) expect(parseSaved(odd)).toEqual({revision: 0, reminders: []})
})
