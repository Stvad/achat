import {afterEach, describe, expect, it, vi} from 'vitest'
import {EngineError} from '@/engine/engine'
import type {Message} from './api'
import {forgetIgnored} from './ignored'
import type {ChatCore} from './core'
import {fakeEngine} from './engine.testing'
import type {LoadedPictures} from './reminderPictures'
import {jpeg} from './reminderPictures.testing'
import {createReminders} from './reminders'
import {sentSize} from './sentSize'

const LIST = 'list'
const about = {roomId: '!r:x', eventId: '$a', senderId: '@bea:x', senderName: 'Bea', trustIssue: null}
const message = (over: object = {}) => ({...about, kind: 'm.text', caption: null, body: 'coming?', status: 'sent', attachment: null, content: {}, ...over}) as unknown as Message
const reminder = (over: object = {}) => ({id: 'one', ...about, text: 'coming?', picture: null, at: 1000, ...over})
const saved = (revision: number, ...reminders: object[]) => ({id: LIST, revision, reminders})

const setUp = ({content = null as unknown, state = 'plain', can_seal = true, sync = 'live', ignored = [] as string[], userId = '@me:x', isUnreachable = false, copy = null as unknown, ignoredUsers = undefined as (() => Promise<string[]>) | undefined} = {}) => {
  /** While it `isUnreachable`, the engine gets this device's `copy`. */
  const server = {content, state, can_seal, sync, ignored, isUnreachable, copy}
  const setSealedData = vi.fn(async ({content}: {content: unknown}) => {
    Object.assign(server, {content, state: 'sealed'})
    return null
  })
  const setData = vi.fn(async ({content}: {content: unknown}) => {
    Object.assign(server, {content, state: 'plain'})
    return null
  })
  const {engine, emit, tellOfCopy} = fakeEngine({
    account: {sealedData: async () => {
      if (server.isUnreachable) tellOfCopy('dev.achat.reminders')
      return {content: server.isUnreachable ? server.copy : server.content, state: server.state, can_seal: server.can_seal}
    }, setSealedData, setData, ignoredUsers: ignoredUsers ?? (async () => server.ignored)},
    session: {syncStatus: async () => ({state: server.sync})},
  })
  const changed = vi.fn(async () => {})
  /** What there's of a photo that was loaded. */
  const forReminder = vi.fn(async (): ReturnType<LoadedPictures['forReminder']> => null)
  const disposers: (() => void)[] = []
  const reminders = createReminders({engine, changed, onDispose: (end: () => void) => { disposers.push(end) }, userId} as unknown as ChatCore, {note: () => {}, forReminder})
  reminders.list() // as achat does at its start
  return {close: () => disposers.forEach(end => end()), reminders, forReminder, tellOfCopy, server, setSealedData, setData, emit, changed, engine}
}
const read = (reminders: ReturnType<typeof setUp>['reminders']) => vi.waitFor(() => {
  const list = reminders.list()
  expect(list).not.toBeNull()
  return list!
})
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  localStorage.clear()
  vi.useRealTimers()
})

it('keeps one reminder for each message, soonest first', async () => {
  const {reminders, server} = setUp()
  await reminders.set(message(), 3000)
  await reminders.set(message({eventId: '$b'}), 2000)
  const [, first] = reminders.list()!
  await reminders.set(message(), 1000)
  expect(reminders.list()!.map(({eventId, at}) => [eventId, at])).toEqual([['$a', 1000], ['$b', 2000]])
  expect(reminders.list()![0].id, 'setting it again must not make another').toBe(first.id)
  expect(server.content).toEqual({...reminders.version(), reminders: reminders.list()})
  expect(reminders.version()!.revision).toBe(3)
  await reminders.move(first.id, 4000)
  expect(reminders.list()!.map(({eventId, at}) => [eventId, at])).toEqual([['$b', 2000], ['$a', 4000]])
  await reminders.remove(first.id)
  expect(reminders.list()!.map(({eventId}) => eventId)).toEqual(['$b'])
})

it('makes an empty list once, for other devices to know of', async () => {
  const {reminders, setSealedData} = setUp()
  await reminders.prepare()
  const {id} = reminders.version()!
  expect([reminders.version(), reminders.list()]).toEqual([{id, revision: 1}, []])
  await reminders.set(message(), 1)
  await reminders.prepare()
  expect(setSealedData).toHaveBeenCalledTimes(2)
  expect([reminders.version(), reminders.list()!.length]).toEqual([{id, revision: 2}, 1])
})

it('keeps what the message said, with its warning, so that nobody has to be asked for it later', async () => {
  const {reminders} = setUp()
  const trustIssue = {text: 'Not encrypted', level: 'warning'}
  const kept = async (over: object) => {
    await reminders.set(message(over), 1)
    return reminders.list()![0]
  }
  expect(await kept({trustIssue})).toMatchObject({senderName: 'Bea', text: 'coming?', trustIssue})
  expect((await kept({body: 'a.jpg', caption: 'look'})).text).toBe('look')
  expect((await kept({body: 'it was the butler', content: {html: 'it was <span data-mx-spoiler>the butler</span>'}})).text).toBe('it was …')
  expect((await kept({body: '👍'.repeat(200)})).text).toBe(`${'👍'.repeat(140)}…`)
  expect((await kept({kind: 'unsupported', body: 'poll'})).text, 'the engine’s name for it says nothing').toBe('')
})

it('saves nothing without the key that encrypts it, and says what to do', async () => {
  for (const locked of [{can_seal: false}, {state: 'locked', can_seal: false}, {state: 'locked'}]) {
    const {reminders, setSealedData} = setUp(locked)
    await expect(reminders.set(message(), 1)).rejects.toThrow('recovery key')
    expect(setSealedData).not.toHaveBeenCalled()
    expect([reminders.list(), reminders.version()]).toEqual([null, null])
  }
})

it('saves nothing that can’t be sealed, also where the list could still be read', async () => {
  const {reminders, server, setSealedData} = setUp({state: 'sealed', content: saved(1, reminder())})
  await read(reminders)
  server.can_seal = false
  await expect(reminders.set(message(), 5)).rejects.toThrow('recovery key')
  expect(setSealedData).not.toHaveBeenCalled()
})

it('shows them once the recovery key is entered', async () => {
  const {reminders, server, emit} = setUp({state: 'locked', can_seal: false})
  expect(reminders.list()).toBeNull()
  Object.assign(server, {state: 'sealed', can_seal: true, content: saved(1, reminder())})
  emit({type: 'encryption_status', status: {}})
  expect(await read(reminders)).toEqual([reminder()])
})

it('asks again at once when the engine has news about its keys, after it couldn’t read its own', async () => {
  vi.useFakeTimers()
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const {emit, engine} = setUp({state: 'sealed', content: saved(1, reminder())})
  await vi.advanceTimersByTimeAsync(0)
  const asked = vi.spyOn(engine.rpc.account, 'sealedData').mockRejectedValue(new EngineError('account.sealed_data', '{"code":"unavailable"}'))
  emit({type: 'account_data_changed', event_type: 'dev.achat.reminders'})
  await vi.advanceTimersByTimeAsync(0)
  expect(asked).toHaveBeenCalledOnce()
  emit({type: 'encryption_status', status: {}})
  await vi.advanceTimersByTimeAsync(0)
  expect(asked).toHaveBeenCalledTimes(2)
})

it('gives up a list that nobody can read any more, so that there can be new reminders', async () => {
  const {reminders} = setUp({state: 'locked'})
  await expect(reminders.set(message(), 1)).rejects.toThrow('recovery key')
  await reminders.dropUnreadable()
  await reminders.set(message(), 1)
  expect(reminders.list()).toHaveLength(1)
})

it('never gives up a list that it can read, or could with the recovery key', async () => {
  for (const kept of [{state: 'sealed', content: saved(1, reminder())}, {state: 'locked', can_seal: false}, {}]) {
    const {reminders, setData} = setUp(kept)
    await reminders.dropUnreadable()
    expect(setData).not.toHaveBeenCalled()
  }
})

it('doesn’t believe a list that isn’t encrypted, because only the server can have made it', async () => {
  const {reminders} = setUp({content: saved(1, reminder()), state: 'plain'})
  expect(await read(reminders)).toEqual([])
})

it('doesn’t take a list that hasn’t arrived yet for an empty one', async () => {
  const {reminders, server, emit, changed} = setUp({sync: 'syncing'})
  reminders.list()
  await vi.waitFor(() => expect(changed).toHaveBeenCalled())
  expect(reminders.list()).toBeNull()
  Object.assign(server, {sync: 'live', state: 'sealed', content: saved(1, reminder())})
  emit({type: 'sync_status', state: 'live'})
  expect(await read(reminders)).toEqual([reminder()])
})

it('waits for the connection before a change, but not forever', async () => {
  vi.useFakeTimers()
  const {reminders, server, emit, setSealedData} = setUp({sync: 'syncing'})
  const saving = reminders.set(message(), 5)
  await vi.advanceTimersByTimeAsync(3000)
  expect(setSealedData).not.toHaveBeenCalled()
  server.sync = 'live'
  emit({type: 'sync_status', state: 'live'})
  await saving
  expect(setSealedData).toHaveBeenCalledOnce()
  server.sync = 'offline'
  const failing = expect(reminders.set(message(), 6)).rejects.toThrow('offline')
  await vi.advanceTimersByTimeAsync(10_000)
  await failing
  expect(reminders.list()![0].at).toBe(5)
})

it('gives up on a server that never answers, and doesn’t hold up the next change', async () => {
  vi.useFakeTimers()
  const {reminders, engine, setSealedData} = setUp({state: 'sealed', content: saved(1, reminder())})
  const {sealedData} = engine.rpc.account
  engine.rpc.account.sealedData = () => new Promise(() => {})
  const failing = expect(reminders.set(message(), 5)).rejects.toThrow('answer')
  await vi.advanceTimersByTimeAsync(30_000)
  await failing
  engine.rpc.account.sealedData = sealedData
  await reminders.set(message(), 6)
  expect([setSealedData.mock.calls.length, reminders.list()![0].at]).toEqual([1, 6])
})

it('says that a reminder is saved once it is, although the server doesn’t answer after that, and hears of later changes', async () => {
  vi.useFakeTimers()
  const {reminders, engine, server, emit} = setUp({state: 'sealed', content: saved(1, reminder())})
  const {sealedData, setSealedData: save} = engine.rpc.account
  engine.rpc.account.setSealedData = async change => {
    engine.rpc.account.sealedData = () => new Promise(() => {})
    return save(change)
  }
  await reminders.set(message(), 5)
  expect([reminders.list()![0].at, reminders.version()!.revision]).toEqual([5, 2])
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  await vi.advanceTimersByTimeAsync(30_000)
  engine.rpc.account.sealedData = sealedData
  server.content = saved(3, reminder({at: 9}))
  emit({type: 'account_data_changed', event_type: 'dev.achat.reminders'})
  await vi.advanceTimersByTimeAsync(0)
  expect(reminders.version()!.revision).toBe(3)
  vi.restoreAllMocks()
})

it('goes on after a server that never answered whether a list can still be read', async () => {
  vi.useFakeTimers()
  const {reminders, engine} = setUp({state: 'sealed', content: saved(1, reminder())})
  const {sealedData} = engine.rpc.account
  engine.rpc.account.sealedData = () => new Promise(() => {})
  const failing = expect(reminders.dropUnreadable()).rejects.toThrow('answer')
  await vi.advanceTimersByTimeAsync(30_000)
  await failing
  engine.rpc.account.sealedData = sealedData
  await reminders.set(message(), 6)
  expect(reminders.list()![0].at).toBe(6)
})

it('changes nothing when it couldn’t be saved', async () => {
  const {reminders, setSealedData} = setUp({state: 'sealed', content: saved(1, reminder())})
  setSealedData.mockRejectedValue(new Error('no'))
  await expect(reminders.set(message(), 2)).rejects.toThrow('no')
  await expect(reminders.remove('one')).rejects.toThrow('no')
  expect(reminders.list()).toEqual([reminder()])
})

it('keeps to its own newer list until the server has that or a later one', async () => {
  const {reminders, server, emit, setSealedData} = setUp({state: 'sealed', content: saved(4, reminder())})
  setSealedData.mockResolvedValue(null) // saved, but not back with a sync yet
  await reminders.set(message(), 7)
  await reminders.set(message(), 8)
  const synced = async (revision: number, at: number) => {
    server.content = saved(revision, reminder({at}))
    emit({type: 'account_data_changed', event_type: 'dev.achat.reminders'})
    await new Promise(resolve => setImmediate(resolve))
    return reminders.list()![0].at
  }
  expect(await synced(5, 7)).toBe(8)
  expect(await synced(7, 9), 'made after ours, on another device').toBe(9)
})

it('goes by the latest look at the list, whichever answers first', async () => {
  const {reminders, emit, engine} = setUp({state: 'sealed', content: saved(1, reminder())})
  await read(reminders)
  const answers: ((value: unknown) => void)[] = []
  engine.rpc.account.sealedData = (() => new Promise(resolve => answers.push(resolve))) as never
  const changed = () => emit({type: 'account_data_changed', event_type: 'dev.achat.reminders'})
  changed()
  changed()
  answers[1]({state: 'sealed', can_seal: true, content: saved(3, reminder({at: 3}))})
  await new Promise(resolve => setImmediate(resolve))
  answers[0]({state: 'sealed', can_seal: true, content: saved(2, reminder({at: 2}))})
  await new Promise(resolve => setImmediate(resolve))
  expect(reminders.list()![0].at).toBe(3)
})

it('leaves out what another version of achat may have written differently', async () => {
  const odd = [null, 3, {}, reminder({at: '5'}), reminder({at: NaN}), reminder({roomId: ''}), reminder({eventId: 7}), reminder({text: null})]
  const content = saved(2, reminder(), ...odd as object[], {...reminder({id: 'two', at: 1, trustIssue: {text: 'x', level: 'loud'}}), more: 1})
  const {reminders} = setUp({content, state: 'sealed'})
  expect(await read(reminders)).toEqual([reminder({id: 'two', at: 1}), reminder()])
  for (const none of [null, 3, [], {}, {id: LIST, revision: '2', reminders: []}, {id: LIST, revision: 2, reminders: {}}, {revision: 2, reminders: []}]) {
    const {reminders} = setUp({content: none, state: 'sealed'})
    expect(await read(reminders)).toEqual([])
    expect(reminders.version()).toBeNull()
  }
})

it('keeps the little picture of a photo, but not beside a warning', async () => {
  const {reminders, forReminder} = setUp()
  const picture = {kind: 'm.image' as const, jpeg: jpeg()}
  forReminder.mockResolvedValue(picture)
  await read(reminders)
  await reminders.set(message({kind: 'm.image'}), 1)
  expect(reminders.list()![0].picture).toEqual(picture)
  await reminders.set(message({kind: 'm.image', trustIssue: {text: 'Not encrypted', level: 'warning'}}), 1)
  expect(reminders.list()![0].picture).toBeNull()
})

it('lets go of pictures where a list gets too long, the latest first, and never of a reminder or its words', async () => {
  const {reminders, server, forReminder} = setUp()
  const words = '👍'.repeat(140)
  await read(reminders)
  forReminder.mockResolvedValue({kind: 'm.image', jpeg: jpeg(64, 2700)})
  for (let i = 0; i < 20; i++) await reminders.set(message({eventId: `$photo${i}`, body: words}), 100 + i)
  const withPicture = () => reminders.list()!.filter(({picture}) => picture).map(({eventId}) => eventId)
  const before = withPicture()
  expect(before.length).toBeGreaterThan(5)
  expect(before).toEqual(Array.from({length: before.length}, (_, i) => `$photo${i}`))
  forReminder.mockResolvedValue(null)
  for (let i = 0; i < 20; i++) await reminders.set(message({eventId: `$words${i}`, body: words}), 1000 + i)
  expect(withPicture().length).toBeLessThan(before.length)
  expect(reminders.list()!.map(({text}) => text)).toEqual(Array(40).fill(words))
  expect(sentSize(server.content)).toBeLessThanOrEqual(60_000)
})

it('reads what an earlier version has set, or has written anew without what it didn’t know', async () => {
  const before = {id: 'one', roomId: '!r:x', eventId: '$a', at: 1000, senderName: 'Bea', text: 'coming?', trustIssue: null}
  const {reminders} = setUp({state: 'sealed', content: saved(1, before)})
  expect(await read(reminders)).toEqual([{...before, senderId: null, picture: null}])
})

it('keeps the picture that a reminder has when it’s set anew where the photo isn’t loaded, unless it’s hidden by now', async () => {
  const {reminders, forReminder} = setUp()
  const picture = {kind: 'm.image' as const, jpeg: jpeg()}
  forReminder.mockResolvedValueOnce(picture)
  await read(reminders)
  const photo = (over: object = {}) => message({kind: 'm.image', attachment: {spoiler: null}, ...over})
  await reminders.set(photo(), 1)
  await reminders.set(photo(), 2)
  expect(reminders.list()).toMatchObject([{at: 2, picture}])
  await reminders.set(photo({attachment: {spoiler: ''}}), 3)
  expect(reminders.list()).toMatchObject([{at: 3, picture: null}])
})

it('keeps every reminder of a list that’s too long even without pictures', async () => {
  const many = Array.from({length: 150}, (_, i) => reminder({id: `${i}`, eventId: `$${i}`, at: i, text: '👍'.repeat(140)}))
  const {reminders} = setUp({state: 'sealed', content: saved(1, ...many)})
  await read(reminders)
  await reminders.move('0', 1000)
  expect(reminders.list()).toHaveLength(150)
})

describe('without a connection', () => {
  const [OLD, NEW] = [saved(1, reminder()), saved(2, reminder({id: 'two', eventId: '$b'}))]
  const ids = (reminders: ReturnType<typeof setUp>['reminders']) => reminders.list()?.map(({id}) => id) ?? null
  const live = {type: 'sync_status', state: 'live'} as const
  /** achat, started without one. */
  const startOffline = async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const world = setUp({state: 'sealed', content: NEW, isUnreachable: true, copy: OLD, sync: 'offline'})
    await read(world.reminders)
    return world
  }

  it('shows this device’s copy, and what the server has as soon as that has answered', async () => {
    const {reminders, server, emit, changed} = await startOffline()
    expect([ids(reminders), reminders.isCopy()]).toEqual([['one'], true])
    changed.mockClear()
    for (let i = 0; i < 5; i++) {
      reminders.list()
      await new Promise(resolve => setImmediate(resolve))
    }
    expect(changed, 'or it would ask without end').not.toHaveBeenCalled()
    Object.assign(server, {isUnreachable: false, sync: 'live'})
    emit(live)
    await vi.waitFor(() => expect(changed, 'without anybody looking at the list').toHaveBeenCalled())
    expect([ids(reminders), reminders.isCopy()]).toEqual([['two'], false])
  })

  it('never makes a change from the copy, also if syncing works', async () => {
    const {reminders, server, setSealedData} = await startOffline()
    server.sync = 'live'
    for (const change of [() => reminders.move('one', 5), () => reminders.remove('one'), () => reminders.set(message(), 5), () => reminders.prepare()]) await expect(change()).rejects.toThrow('You’re offline')
    expect(setSealedData).not.toHaveBeenCalled()
    server.isUnreachable = false
    await reminders.move('two', 5)
    expect(server.content).toMatchObject({revision: 3, reminders: [{id: 'two', at: 5}]})
  })

  it('goes on with what it knows rather than an older copy', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const {reminders, server, emit} = setUp({state: 'sealed', content: NEW})
    await read(reminders)
    Object.assign(server, {isUnreachable: true, copy: OLD})
    emit({type: 'account_data_changed', event_type: 'dev.achat.reminders'})
    await new Promise(resolve => setImmediate(resolve))
    expect(ids(reminders)).toEqual(['two'])
  })

  it('never gives up a list because a copy of it can’t be opened', async () => {
    const {reminders, server, setData} = setUp({state: 'locked', isUnreachable: true, content: NEW})
    await expect(reminders.dropUnreadable()).rejects.toThrow('You’re offline')
    expect(setData).not.toHaveBeenCalled()
    server.isUnreachable = false
    await reminders.dropUnreadable()
    expect(setData).toHaveBeenCalledTimes(1)
  })

  it('doesn’t mind a copy of something else', async () => {
    const {reminders, tellOfCopy} = setUp({state: 'sealed', content: OLD})
    await read(reminders)
    const moving = reminders.move('one', 5)
    for (let i = 0; i < 20; i++) {
      tellOfCopy('m.direct')
      await Promise.resolve()
    }
    await moving
    expect(reminders.list()![0].at).toBe(5)
  })

  describe('asks the server', () => {
    const [offline, status] = [{type: 'sync_status', state: 'offline'}, {type: 'encryption_status', status: {}}] as const
    const setUpCounted = async (over: Parameters<typeof setUp>[0]) => {
      vi.useFakeTimers()
      vi.spyOn(console, 'warn').mockImplementation(() => {})
      const world = setUp({state: 'sealed', content: NEW, ...over})
      const asked = vi.spyOn(world.engine.rpc.account, 'sealedData')
      await vi.advanceTimersByTimeAsync(0)
      return {...world, asked}
    }

    it('no more often for being looked at, or for what the engine says of its keys, and at once when syncing works', async () => {
      const {reminders, server, emit, asked} = await setUpCounted({isUnreachable: true, copy: OLD, sync: 'offline'})
      emit(offline)
      for (let i = 0; i < 30; i++) {
        emit(status)
        reminders.list()
        await vi.advanceTimersByTimeAsync(1000)
      }
      expect(asked).not.toHaveBeenCalled()
      Object.assign(server, {isUnreachable: false, sync: 'live'})
      emit(live)
      await vi.advanceTimersByTimeAsync(0)
      expect([asked.mock.calls.length, ids(reminders), reminders.isCopy()]).toEqual([1, ['two'], false])
    })

    it('ever more rarely, and by itself, but never waits longer than a minute while syncing works', async () => {
      const {reminders, server, asked} = await setUpCounted({isUnreachable: true, copy: OLD})
      await vi.advanceTimersByTimeAsync(3_600_000)
      expect(asked.mock.calls.length).toBeGreaterThan(55)
      expect(asked.mock.calls.length).toBeLessThan(70)
      server.isUnreachable = false
      await vi.advanceTimersByTimeAsync(60_000)
      expect(ids(reminders)).toEqual(['two'])
      asked.mockClear()
      await vi.advanceTimersByTimeAsync(3_600_000)
      expect(asked, 'it has the answer').not.toHaveBeenCalled()
    })

    it('a few times an hour while syncing doesn’t work, also if that keeps trying', async () => {
      const {reminders, server, emit, asked} = await setUpCounted({isUnreachable: true, copy: OLD, sync: 'offline'})
      const hour = async () => {
        for (let i = 0; i < 240; i++) {
          emit(offline)
          emit({type: 'sync_status', state: 'syncing'})
          await vi.advanceTimersByTimeAsync(15_000)
        }
      }
      await hour()
      expect(asked.mock.calls.length).toBeGreaterThan(3)
      expect(asked.mock.calls.length).toBeLessThan(8)
      server.isUnreachable = false
      await hour()
      expect(ids(reminders)).toEqual(['two'])
    })

    it('again in seconds after a failure that syncing didn’t notice', async () => {
      const {reminders, server} = await setUpCounted({isUnreachable: true, copy: OLD})
      server.isUnreachable = false
      await vi.advanceTimersByTimeAsync(2000)
      expect([ids(reminders), reminders.isCopy()]).toEqual([['two'], false])
    })

    it('soon again if the connection that came back breaks off at once', async () => {
      const {reminders, server, emit} = await setUpCounted({isUnreachable: true, copy: OLD})
      emit(offline)
      await vi.advanceTimersByTimeAsync(3_600_000)
      emit(live)
      await vi.advanceTimersByTimeAsync(0)
      server.isUnreachable = false
      await vi.advanceTimersByTimeAsync(2000)
      expect(ids(reminders)).toEqual(['two'])
    })

    it('anew when syncing comes back once more, while the question before still waits', async () => {
      const {reminders, engine, server, emit} = await setUpCounted({isUnreachable: true, copy: OLD, sync: 'offline'})
      const {sealedData} = engine.rpc.account
      engine.rpc.account.sealedData = () => new Promise(() => {})
      emit(live)
      engine.rpc.account.sealedData = sealedData
      Object.assign(server, {isUnreachable: false, sync: 'live'})
      emit(live)
      await vi.advanceTimersByTimeAsync(0)
      expect([ids(reminders), reminders.isCopy()]).toEqual([['two'], false])
    })

    it('for news that it couldn’t get, as soon as syncing works', async () => {
      const {reminders, server, emit} = await setUpCounted({content: OLD})
      expect(ids(reminders)).toEqual(['one'])
      Object.assign(server, {isUnreachable: true, copy: OLD, content: NEW})
      emit({type: 'account_data_changed', event_type: 'dev.achat.reminders'})
      emit(offline)
      await vi.advanceTimersByTimeAsync(0)
      server.isUnreachable = false
      emit(live)
      await vi.advanceTimersByTimeAsync(0)
      expect(ids(reminders)).toEqual(['two'])
    })

    it('or opens the copy, once the key is there', async () => {
      const {reminders, server, emit} = await setUpCounted({isUnreachable: true, state: 'locked', can_seal: false, copy: null, sync: 'offline'})
      emit(offline)
      expect(reminders.list()).toBeNull()
      Object.assign(server, {state: 'sealed', can_seal: true, copy: OLD})
      emit(status)
      await vi.advanceTimersByTimeAsync(0)
      expect([ids(reminders), reminders.isCopy()]).toEqual([['one'], true])
    })

    it('once a key is there to make a list with', async () => {
      const {reminders, server, emit} = await setUpCounted({state: 'plain', can_seal: false, content: null})
      expect(reminders.list()).toBeNull()
      server.can_seal = true
      emit(status)
      await vi.advanceTimersByTimeAsync(0)
      expect(reminders.list()).toEqual([])
    })

    describe('which takes a while', () => {
      /** Each question waits until it's answered here, in any order. */
      const setUpSlow = async () => {
        const world = await setUpCounted({state: 'locked', can_seal: false, content: null})
        const answers: ((answer: object | null) => Promise<unknown>)[] = []
        const asked = vi.fn(() => new Promise<never>((resolve, reject) => {
          answers.push(answer => {
            if (answer) resolve({state: 'sealed', can_seal: true, content: NEW, ...answer} as never)
            else reject(new Error('no answer'))
            return vi.advanceTimersByTimeAsync(0)
          })
        }))
        world.engine.rpc.account.sealedData = asked
        return {...world, asked, answers}
      }
      const news = {type: 'account_data_changed', event_type: 'dev.achat.reminders'} as const
      /** With another key than this device has. */
      const locked = {state: 'locked', can_seal: true, content: null}

      it('once more if the key came while it was asking', async () => {
        const {reminders, emit, asked, answers} = await setUpSlow()
        for (let i = 0; i < 4; i++) emit(status)
        expect(asked).toHaveBeenCalledOnce()
        await answers[0](locked)
        expect(asked).toHaveBeenCalledTimes(2)
        await answers[1]({})
        expect(ids(reminders)).toEqual(['two'])
      })

      it('for the key if the newest answer needs it, also if an older one comes later', async () => {
        const {emit, asked, answers} = await setUpSlow()
        emit(news)
        emit(news)
        await answers[1](locked)
        await answers[0]({})
        emit(status)
        expect(asked).toHaveBeenCalledTimes(3)
      })

      it('not again because an older question fails late', async () => {
        const {emit, asked, answers} = await setUpSlow()
        emit(news)
        emit(news)
        await answers[1]({})
        await answers[0](null)
        await vi.advanceTimersByTimeAsync(3_600_000)
        emit(live)
        expect(asked).toHaveBeenCalledTimes(2)
      })

      it.each([['fails', null], ['needs a key', locked]])('no more once achat is closed, also if the last question %s', async (_, answer) => {
        const {close, emit, asked, answers} = await setUpSlow()
        emit(status)
        emit(status)
        close()
        await answers[0](answer)
        await vi.advanceTimersByTimeAsync(3_600_000)
        expect(asked).toHaveBeenCalledOnce()
      })
    })

    it('no more once achat is closed', async () => {
      const {close, asked} = await setUpCounted({isUnreachable: true, copy: OLD})
      close()
      await vi.advanceTimersByTimeAsync(3_600_000)
      expect(asked).not.toHaveBeenCalled()
    })
  })

  it('lets go of the copy if the list can’t be read any more', async () => {
    const {reminders, server, emit} = await startOffline()
    Object.assign(server, {isUnreachable: false, state: 'locked', content: null})
    emit(live)
    await vi.waitFor(() => expect(reminders.list()).toBeNull())
  })
})

describe('of someone who’s ignored', () => {
  const photo = reminder({picture: {kind: 'm.image', jpeg: jpeg()}})
  const list = {state: 'sealed', content: saved(1, photo, reminder({id: 'two', eventId: '$b', senderId: null}))}
  const [HIDDEN, SHOWN] = [[['', false], ['coming?', false]], [['coming?', true], ['coming?', false]]]
  const shownIn = (reminders: ReturnType<typeof setUp>['reminders']) => reminders.list()?.map(({text, picture}) => [text, !!picture]) ?? null
  const live = {type: 'sync_status', state: 'live'} as const

  it('says nothing of the message, and keeps it for when that changes', async () => {
    const {reminders, server, emit} = setUp({...list, ignored: ['@bea:x']})
    await read(reminders)
    expect(shownIn(reminders)).toEqual(HIDDEN)
    await reminders.move('one', 1)
    expect(server.content).toMatchObject({reminders: [{...photo, at: 1}, {}]})
    server.ignored = []
    emit({type: 'account_data_changed', event_type: 'm.ignored_user_list'})
    await vi.waitFor(() => expect(shownIn(reminders)).toEqual(SHOWN))
  })

  it('goes by what the server said last while it doesn’t say, also if that was nobody', async () => {
    for (const [ignored, shown] of [[['@bea:x'], HIDDEN], [[], SHOWN]] as const) {
      await read(setUp({...list, ignored: [...ignored]}).reminders)
      const {reminders} = setUp({...list, ignoredUsers: () => new Promise(() => {})})
      expect(await read(reminders).then(() => shownIn(reminders))).toEqual(shown)
    }
    await forgetIgnored()
    expect(localStorage).toHaveLength(0)
  })

  const NEVER = () => new Promise<string[]>(() => {})
  it('doesn’t go by what somebody else ignores', async () => {
    vi.useFakeTimers()
    const first = setUp(list)
    await vi.advanceTimersByTimeAsync(0)
    expect(shownIn(first.reminders)).toEqual(SHOWN)
    const {reminders} = setUp({...list, userId: '@you:x', ignoredUsers: NEVER})
    await vi.advanceTimersByTimeAsync(10_000)
    expect(shownIn(reminders)).toEqual(HIDDEN)
  })

  it('keeps nothing rather than what was true before, if there’s no room', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    const kept = new Map([['achat.ignored @me:x', '[]']])
    vi.stubGlobal('localStorage', {getItem: (key: string) => kept.get(key) ?? null, setItem: () => { throw new Error('full') }, removeItem: (key: string) => kept.delete(key), clear: () => {}})
    const {reminders} = setUp({...list, ignored: ['@bea:x']})
    await vi.waitFor(() => expect(shownIn(reminders)).toEqual(HIDDEN))
    expect(kept.size).toBe(0)
  })

  it('gives the same list until something about it changes', async () => {
    const {reminders} = setUp(list)
    const before = await read(reminders)
    expect(reminders.list()).toBe(before)
    await reminders.move('one', 5)
    expect(reminders.list()).not.toBe(before)
  })

  it('takes everybody for ignored while the server has never said, and asks again once there’s a connection', async () => {
    const ignoredUsers = vi.fn(async () => [] as string[]).mockRejectedValueOnce(new Error('offline'))
    const {reminders, emit, changed} = setUp({...list, ignoredUsers})
    await read(reminders)
    expect(shownIn(reminders)).toEqual(HIDDEN)
    changed.mockClear()
    emit(live)
    await vi.waitFor(() => expect(shownIn(reminders)).toEqual(SHOWN))
    expect(changed).toHaveBeenCalled()
    emit(live)
    expect(ignoredUsers).toHaveBeenCalledTimes(2)
  })

  it('shows reminders without waiting for ever, and takes an answer that comes late', async () => {
    vi.useFakeTimers()
    const {promise, resolve} = Promise.withResolvers<string[]>()
    const {reminders} = setUp({...list, ignoredUsers: () => promise})
    reminders.list()
    await vi.advanceTimersByTimeAsync(9000)
    expect(shownIn(reminders)).toBeNull()
    await vi.advanceTimersByTimeAsync(1000)
    expect(shownIn(reminders)).toEqual(HIDDEN)
    resolve([])
    await vi.advanceTimersByTimeAsync(0)
    expect(shownIn(reminders)).toEqual(SHOWN)
  })

  it('goes by the newest answer, whichever comes last', async () => {
    const [first, second] = [Promise.withResolvers<string[]>(), Promise.withResolvers<string[]>()]
    const ignoredUsers = vi.fn(() => second.promise).mockReturnValueOnce(first.promise)
    const {reminders, emit} = setUp({...list, ignoredUsers})
    reminders.list()
    emit({type: 'account_data_changed', event_type: 'm.ignored_user_list'})
    second.resolve(['@bea:x'])
    await read(reminders)
    first.resolve([])
    await new Promise(resolve => setImmediate(resolve))
    expect(shownIn(reminders)).toEqual(HIDDEN)
    expect(localStorage.getItem('achat.ignored @me:x')).toBe('["@bea:x"]')
  })
})
