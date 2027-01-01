import {beforeEach, afterEach, expect, it, vi} from 'vitest'
import {EngineError} from '@/engine/engine'
import type {ReactionGroup} from '@/engine/generated/protocol'
import type {Message, Reaction} from './api'
import type {ChatCore} from './core'
import {fakeEngine, item} from './engine.testing'
import {createOwnReactions} from './ownReactions'

const message = {eventId: '$m', roomId: '!r:x', senderId: '@ann:x', mine: false, reactions: [] as Reaction[]} as unknown as Message
beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

/** `ignores` says which calls do nothing, by their number. What the others do shows after `late`. Where the usual list doesn't have
 *  the message, they do it on the server, and nothing shows by itself. */
const start = ({ignores = () => false, isInUsual = true, late = 0}: {ignores?: (call: number) => boolean; isInUsual?: boolean; late?: number} = {}) => {
  let isThere = false
  const at = {isInUsual, isClosed: false, isOnServer: false}
  let content: object = {}
  const now = () => item('m', {event_id: '$m', ...content, reactions: (isThere ? [{key: '👍', senders: ['@me:x']}] : []) satisfies ReactionGroup[]})
  const remove = () => {
    [content, isThere] = [{content: {kind: 'redacted'}}, false]
    emit({type: 'timeline_diff', subscription: 1, diffs: []})
  }
  const elsewhere = () => {
    isThere = !isThere
    emit({type: 'timeline_diff', subscription: 1, diffs: []})
  }
  const react = vi.fn(async () => {
    if (ignores(react.mock.calls.length)) return null
    if (!at.isInUsual) at.isOnServer = !at.isOnServer
    else if (late) setTimeout(elsewhere, late)
    else elsewhere()
    return null
  })
  const takeBack = vi.fn(async () => false)
  const reactionEventIds = vi.fn(async () => (at.isOnServer ? ['$r'] : []))
  const {engine, emit, listeners} = fakeEngine({messages: {react, reactionEventIds}})
  const [endings, changed]: [(() => void)[], ReturnType<typeof vi.fn>] = [[], vi.fn()]
  const own = createOwnReactions({engine, userId: '@me:x', rooms: () => [{room_id: '!r:x', is_tombstoned: at.isClosed}], changed, onDispose: (act: () => void) => endings.push(act)} as unknown as ChatCore, {inUsual: () => (at.isInUsual ? now() : null), takeBack})
  return {own, react, reactionEventIds, takeBack, at, elsewhere, remove, changed, listeners, isThere: () => isThere, shown: () => own.shown(now()).reactions.length > 0, end: () => endings.forEach(act => act())}
}

it('tells the engine once of a single click, in whatever list the message is', async () => {
  for (const isInUsual of [true, false]) {
    const {own, react, changed} = start({isInUsual})
    await own.toggle(message, '👍')
    await vi.advanceTimersByTimeAsync(60_000)
    expect([react.mock.calls, changed.mock.calls]).toEqual([[[{room_id: '!r:x', event_id: '$m', key: '👍', extra: {'dev.achat.reacts_to': '@ann:x'}}]], []])
  }
})

it('doesn’t say that one to a message of one’s own is for anybody', async () => {
  const {own, react} = start()
  await own.toggle({...message, senderId: '@me:x', mine: true}, '👍')
  expect(react.mock.calls).toEqual([[{room_id: '!r:x', event_id: '$m', key: '👍', extra: {}}]])
})

it('tells it of a second click right away, shows that, and is done once it’s so', async () => {
  const {own, react, changed, shown, isThere} = start()
  await own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(50)
  const second = own.toggle(message, '👍')
  expect([shown(), changed.mock.calls]).toEqual([false, [['!r:x']]])
  await vi.advanceTimersByTimeAsync(0)
  await second
  expect([react.mock.calls.length, isThere()]).toEqual([2, false])
  await vi.advanceTimersByTimeAsync(10_000)
  expect(changed, 'from now on it’s as the engine has it').toHaveBeenCalledTimes(2)
  expect(vi.getTimerCount()).toBe(0)
})

it('tells it again when that did nothing, however often it was clicked before', async () => {
  const {own, react, isThere} = start({ignores: call => call === 10 || call === 11})
  for (let i = 0; i < 9; i++) {
    void own.toggle(message, '👍')
    await vi.advanceTimersByTimeAsync(20)
  }
  void own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(5000)
  expect([isThere(), react.mock.calls.length]).toEqual([false, 12])
})

it('gives up when the engine never does it, says so, and shows how it is', async () => {
  const {own, shown, react} = start({ignores: call => call > 1})
  await own.toggle(message, '👍')
  const failed = expect(own.toggle(message, '👍')).rejects.toThrow('The reaction didn’t get there')
  await vi.advanceTimersByTimeAsync(1000)
  expect(shown()).toBe(false)
  await vi.advanceTimersByTimeAsync(20_000)
  await failed
  expect([shown(), react.mock.calls.length]).toEqual([true, 7])
})

it('doesn’t wait with the second click for the answer to the first, which can take long after it’s done', async () => {
  const {own, react, isThere} = start()
  const now = react.getMockImplementation()!
  react.mockImplementation(async () => {
    await now()
    return new Promise(() => {})
  })
  void own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(50)
  void own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(0)
  expect([react.mock.calls.length, isThere()]).toEqual([2, false])
})

it.each([['at once', 0], ['after the list has changed, and it changes back', 500]])('doesn’t repeat what fails %s', async (_, ms) => {
  const {own, react, elsewhere, shown} = start()
  await own.toggle(message, '👍')
  react.mockImplementation(async () => {
    if (ms) {
      elsewhere()
      await new Promise(resolve => setTimeout(resolve, ms))
      elsewhere()
    }
    throw new Error('offline')
  })
  const settled = vi.fn()
  const second = own.toggle(message, '👍').catch((error: Error) => error.message).finally(settled)
  await vi.advanceTimersByTimeAsync(50)
  expect(settled, 'at once').toHaveBeenCalledTimes(1)
  await vi.advanceTimersByTimeAsync(20_000)
  expect([react.mock.calls.length, shown()]).toEqual([2, true])
  expect(await second).toBe(ms ? undefined : 'offline') // it had looked right
})

it('goes on after a failure if it was clicked again meanwhile', async () => {
  const {own, react, isThere, shown} = start({ignores: call => call === 2})
  const {promise, reject} = Promise.withResolvers<null>()
  react.mockReturnValueOnce(promise)
  const first = own.toggle(message, '👍').catch(() => {})
  void own.toggle(message, '👍')
  void own.toggle(message, '👍')
  reject(new Error('offline'))
  await first
  expect(shown(), 'the first click is no matter any more').toBe(true)
  await vi.advanceTimersByTimeAsync(1000)
  expect([react.mock.calls.length, isThere()]).toEqual([3, true])
})

it('takes no failure of an earlier click for one of the last', async () => {
  const {own, react, isThere} = start()
  await own.toggle(message, '👍')
  const {promise, reject} = Promise.withResolvers<null>()
  react.mockReturnValueOnce(promise)
  own.toggle(message, '👍').catch(() => {})
  await vi.advanceTimersByTimeAsync(100)
  own.toggle(message, '👍').catch(() => {})
  own.toggle(message, '👍').catch(() => {})
  reject(new Error('offline'))
  await vi.advanceTimersByTimeAsync(5000)
  expect([react.mock.calls.length, isThere()]).toEqual([3, false])
})

it('takes no failure of an earlier click for one of the last also when the engine was told of that already', async () => {
  const {own, react, elsewhere, isThere} = start({ignores: call => call === 3})
  await own.toggle(message, '👍')
  const {promise, reject} = Promise.withResolvers<null>()
  react.mockImplementationOnce(() => {
    elsewhere() // the list shows it before the answer
    return promise
  })
  own.toggle(message, '👍').catch(() => {})
  await vi.advanceTimersByTimeAsync(100)
  const third = own.toggle(message, '👍').then(() => 'done', (error: Error) => error.message)
  await vi.advanceTimersByTimeAsync(100)
  expect(react, 'which did nothing').toHaveBeenCalledTimes(3)
  reject(new Error('offline'))
  await vi.advanceTimersByTimeAsync(5000)
  expect([await third, react.mock.calls.length, isThere()]).toEqual(['done', 4, true])
})

it('tells it again also while an earlier call is never answered', async () => {
  const {own, react, isThere} = start({ignores: call => call === 2})
  const now = react.getMockImplementation()!
  react.mockImplementationOnce(async () => {
    await now()
    return new Promise(() => {})
  })
  void own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(50)
  void own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(1000)
  expect([react.mock.calls.length, isThere()]).toEqual([3, false])
})

it('goes by the answer where the usual list doesn’t have the message, because others hear of it late', async () => {
  const {own, react, elsewhere} = start({isInUsual: false, ignores: () => true})
  void own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(5000)
  elsewhere()
  await vi.advanceTimersByTimeAsync(60_000)
  expect(react).toHaveBeenCalledTimes(1)
})

it('gives the engine a moment when it changes again after fast clicks', async () => {
  const {own, react, elsewhere, isThere} = start()
  await own.toggle(message, '👍')
  void own.toggle(message, '👍')
  void own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(1000)
  elsewhere()
  await vi.advanceTimersByTimeAsync(200)
  elsewhere()
  await vi.advanceTimersByTimeAsync(20_000)
  expect([react.mock.calls.length, isThere()]).toEqual([1, true])
})

it('looks after it also after a click that wasn’t fast, if the list was so late that the engine was told twice', async () => {
  const {own, react, isThere} = start({late: 400})
  await own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(15_000)
  void own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(500)
  expect([isThere(), react.mock.calls.length], 'the second call hasn’t shown yet, and will bring it back').toEqual([false, 3])
  await vi.advanceTimersByTimeAsync(20_000)
  expect([isThere(), vi.getTimerCount()]).toEqual([false, 0])
})

it('lets go when the message is deleted', async () => {
  const {own, react, remove, shown} = start()
  await own.toggle(message, '👍')
  void own.toggle(message, '👍')
  void own.toggle(message, '👍')
  remove()
  expect(shown()).toBe(false)
  await vi.advanceTimersByTimeAsync(20_000)
  expect([react.mock.calls.length, shown()]).toEqual([1, false])
})

it.each<[string, Parameters<typeof start>[0], (world: ReturnType<typeof start>) => void]>([
  ['the list hears of it long after the answer', {late: 2000}, () => {}],
  ['the engine did nothing', {ignores: () => true}, () => {}],
  ['the list starts over before it shows', {late: 2000}, ({at}) => { at.isInUsual = false }],
  ['another device takes it back', {}, ({elsewhere}) => elsewhere()],
])('tells the engine only once of a single click when %s', async (_, how, happens) => {
  const world = start(how)
  await world.own.toggle(message, '👍')
  happens(world)
  await vi.advanceTimersByTimeAsync(60_000)
  expect(world.react).toHaveBeenCalledTimes(1)
})

it('switches what’s shown and not what was clicked before, once that has been shown', async () => {
  const {own, react, shown, elsewhere, isThere} = start()
  await own.toggle(message, '👍')
  expect(shown()).toBe(true)
  await vi.advanceTimersByTimeAsync(300)
  elsewhere() // or the server refuses it after all
  expect(shown()).toBe(false)
  void own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(20_000)
  expect([react.mock.calls.length, isThere()]).toEqual([2, true])
})

it('takes back the first click with a second one before the first shows, but not much later', async () => {
  for (const [pause, isThereInTheEnd] of [[200, false], [1500, true]] as const) {
    const {own, isThere} = start({late: 1800})
    await own.toggle(message, '👍')
    await vi.advanceTimersByTimeAsync(pause)
    void own.toggle(message, '👍')
    await vi.advanceTimersByTimeAsync(30_000)
    expect(isThere(), `after ${pause} ms`).toBe(isThereInTheEnd)
  }
})

it('gives up when the server never answers, shows how it is, and sends the next click', async () => {
  const {own, react, shown} = start({isInUsual: false})
  react.mockReturnValueOnce(new Promise(() => {}))
  void own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(100)
  own.toggle(message, '👍').catch(() => {})
  const third = own.toggle(message, '👍').catch((error: Error) => error.message)
  expect(shown()).toBe(true)
  await vi.advanceTimersByTimeAsync(30_000)
  expect([await third, shown(), react.mock.calls.length, vi.getTimerCount()]).toEqual(['The server didn’t answer', false, 1, 0])
  await own.toggle(message, '👍')
  expect(react).toHaveBeenCalledTimes(2)
})

it('looks after it for as long after a slow answer as after a quick one', async () => {
  const {own, react, at, elsewhere} = start({isInUsual: false})
  await own.toggle(message, '👍')
  react.mockImplementationOnce(async () => {
    await new Promise(resolve => setTimeout(resolve, 9000))
    at.isOnServer = false
    return null
  })
  void own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(15_000)
  at.isInUsual = true
  elsewhere() // the first one, which the list had missed
  await vi.advanceTimersByTimeAsync(1000)
  expect(react).toHaveBeenCalledTimes(3)
})

/** A server whose look-up of reactions, for the engine too, says what was there a moment ago. */
const lagging = (lag: number) => {
  const world = start({isInUsual: false})
  let [isThere, isSaid] = [false, false]
  const set = (now: boolean) => {
    isThere = now
    setTimeout(() => { isSaid = now }, lag)
  }
  world.react.mockImplementation(async () => {
    if (!isSaid && isThere) throw new EngineError('messages.react', JSON.stringify({code: 'failed', report: {frames: [], http: {status: 400, errcode: 'M_DUPLICATE_ANNOTATION'}}}))
    set(!isSaid)
    return null
  })
  world.reactionEventIds.mockImplementation(async () => (isSaid ? ['$r'] : []))
  return {...world, isThere: () => isThere}
}
const mine = {...message, reactions: [{key: '👍', count: 1, mine: true, by: ['@me:x']}]}

it.each([50, 200, 450, 800])('isn’t misled by a server that says what was there %i ms ago', async lag => {
  for (const pause of [0, 5000]) {
    const {own, isThere} = lagging(lag)
    await own.toggle(message, '👍')
    await vi.advanceTimersByTimeAsync(pause)
    const second = own.toggle(mine, '👍')
    await vi.advanceTimersByTimeAsync(60_000)
    await second
    expect(isThere(), `after ${pause} ms`).toBe(false)
  }
})

it('stops asking when every other look-up says something else', async () => {
  for (const isFirst of [true, false]) {
    const {own, reactionEventIds} = start({isInUsual: false})
    await own.toggle(message, '👍')
    let nr = 0
    reactionEventIds.mockImplementation(async () => ((nr++ % 2 === 0) === isFirst ? ['$r'] : []))
    own.toggle(mine, '👍').catch(() => {})
    await vi.advanceTimersByTimeAsync(60_000)
    const asked = reactionEventIds.mock.calls.length
    await vi.advanceTimersByTimeAsync(600_000)
    expect(reactionEventIds.mock.calls.length, `after ${asked}, the first ${isFirst}`).toBe(asked)
    expect(asked).toBeLessThan(20)
  }
})

it('asks again when a look-up fails and it was clicked again meanwhile', async () => {
  const {own, react, reactionEventIds} = start({isInUsual: false})
  await own.toggle(message, '👍')
  const {promise, reject} = Promise.withResolvers<string[]>()
  reactionEventIds.mockReturnValueOnce(promise)
  void own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(10)
  void own.toggle(message, '👍')
  void own.toggle(message, '👍')
  reject(new Error('offline'))
  await vi.advanceTimersByTimeAsync(20_000)
  expect(react).toHaveBeenCalledTimes(2)
})

it('keeps newer clicks when the first call fails after it was given up', async () => {
  const {own, react, changed} = start({isInUsual: false})
  const {promise, reject} = Promise.withResolvers<null>()
  react.mockReturnValueOnce(promise)
  own.toggle(message, '👍').catch(() => {})
  own.toggle(message, '👍').catch(() => {})
  await vi.advanceTimersByTimeAsync(31_000)
  await own.toggle(message, '👍')
  reject(new Error('offline'))
  await vi.advanceTimersByTimeAsync(2000)
  changed.mockClear()
  void own.toggle(mine, '👍')
  expect(changed, 'it knows of the one before, and looks after this').toHaveBeenCalled()
})

it('leaves it to another device soon after clicks that weren’t fast, if the engine was told once', async () => {
  const {own, react, elsewhere, isThere} = start()
  await own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(25_000)
  void own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(5000)
  elsewhere()
  await vi.advanceTimersByTimeAsync(30_000)
  expect([react.mock.calls.length, isThere()]).toEqual([2, true])
})

it('asks nothing more once the chat is over, also while it waits for the server', async () => {
  for (const pause of [0, 10, 400]) {
    const {own, react, reactionEventIds, end} = start({isInUsual: false, ignores: call => call > 1})
    await own.toggle(message, '👍')
    reactionEventIds.mockImplementation(async () => {
      if (reactionEventIds.mock.calls.length > 20) throw new Error('without end') // or this would never fail
      return new Promise(() => {})
    })
    // Then it's at the look before it tells the engine again.
    if (pause === 400) reactionEventIds.mockResolvedValueOnce(['$r']).mockResolvedValueOnce(['$r'])
    const second = own.toggle(message, '👍')
    await vi.advanceTimersByTimeAsync(pause)
    const asked = [reactionEventIds.mock.calls.length, react.mock.calls.length]
    end()
    await second
    await vi.advanceTimersByTimeAsync(60_000)
    expect([reactionEventIds.mock.calls.length, react.mock.calls.length], `after ${pause} ms`).toEqual(asked)
  }
})

it('asks nothing once the chat is over while the first click is on its way', async () => {
  const {own, react, reactionEventIds, end} = start({isInUsual: false})
  react.mockReturnValueOnce(new Promise(() => {}))
  void own.toggle(message, '👍')
  const second = own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(10)
  end()
  await second
  expect(reactionEventIds).not.toHaveBeenCalled()
})

it('stops when the chat is closed meanwhile', async () => {
  const {own, react, at} = start({ignores: call => call > 1})
  await own.toggle(message, '👍')
  const second = own.toggle(message, '👍').catch((error: Error) => error.message)
  await vi.advanceTimersByTimeAsync(100)
  at.isClosed = true
  await vi.advanceTimersByTimeAsync(20_000)
  expect([await second, react.mock.calls.length]).toEqual(['This chat is closed, so nothing was sent.', 2])
})

it('has as much patience after each click, and none left over once it’s right', async () => {
  const {own, react, isThere} = start({ignores: call => (call > 1 && call < 6) || call === 7, late: 40})
  await own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(100)
  const second = vi.fn()
  void own.toggle(message, '👍').then(second)
  await vi.advanceTimersByTimeAsync(300 + 600 + 1200 + 2400 + 100)
  expect([isThere(), react.mock.calls.length, second.mock.calls.length]).toEqual([false, 6, 1])
  void own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(1000)
  expect([isThere(), react.mock.calls.length]).toEqual([true, 8])
})

it('fails like the engine does after a single click, and leaves nothing behind', async () => {
  const {own, react, listeners, end} = start()
  react.mockRejectedValueOnce(new Error('offline'))
  await expect(own.toggle(message, '👍')).rejects.toThrow('offline')
  react.mockResolvedValue(null)
  void own.toggle(message, '👍')
  const second = own.toggle(message, '👍')
  void own.toggle(message, '👍')
  await vi.advanceTimersByTimeAsync(100)
  const told = react.mock.calls.length
  end()
  await second
  await vi.advanceTimersByTimeAsync(20_000)
  expect([listeners.size, vi.getTimerCount(), react.mock.calls.length]).toEqual([0, 0, told])
})

it('takes no offence when the server has it already, from a device that this one hasn’t heard of', async () => {
  const {own, react} = start({isInUsual: false})
  react.mockRejectedValueOnce(new EngineError('messages.react', JSON.stringify({code: 'internal', report: {frames: [], http: {status: 400, errcode: 'M_DUPLICATE_ANNOTATION', message: null, body: null, url: null}}})))
  await own.toggle(message, '👍')
  expect(own.isMine(message, '👍')).toBe(true)
})

it('says whether one’s own reaction is there as of the last click, so that the next one does the opposite', async () => {
  for (const isInUsual of [true, false]) {
    const {own, isThere, at} = start({isInUsual})
    const isOnServer = () => (isInUsual ? isThere() : at.isOnServer)
    for (const on of [true, false, true]) {
      expect(own.isMine(message, '👍')).toBe(!on)
      void own.toggle(message, '👍') // which hears nothing of it by itself
      expect(own.isMine(message, '👍')).toBe(on)
      await vi.advanceTimersByTimeAsync(300)
    }
    await vi.advanceTimersByTimeAsync(5000)
    expect(isOnServer()).toBe(true)
  }
  const {own} = start({isInUsual: false})
  expect(own.isMine({...message, reactions: [{key: '👍', count: 1, mine: true, by: ['@me:x']}]}, '👍')).toBe(true)
})

it('takes back one that came long after an old message without telling the engine, which would send it again', async () => {
  const {own, react, takeBack, shown} = start({isInUsual: false})
  takeBack.mockResolvedValueOnce(true)
  const old = {...message, reactions: [{key: '👍', count: 1, mine: true, by: ['@me:x']}]}
  await own.toggle(old, '👍')
  await vi.advanceTimersByTimeAsync(1000)
  expect([takeBack.mock.calls, react.mock.calls.length]).toEqual([[[old, '👍']], 0])
  void own.toggle(message, '👍')
  expect(shown()).toBe(true)
  await vi.advanceTimersByTimeAsync(20_000)
  expect(react, 'and puts it there again').toHaveBeenCalledTimes(1)
})
