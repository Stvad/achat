import fc from 'fast-check'
import {beforeEach, describe, expect, it, onTestFinished, vi} from 'vitest'
import type {EditNews} from '@/engine/editWatch'
import type {TimelineItemView} from '@/engine/generated/protocol'
import {createAnswers, fuzz} from '@/fuzz.testing'
import {fakeEngine, item} from './engine.testing'
import {createEngineChat} from './engineChat'

// Two messages in one room, edited here again and again, and on another device too, while achat is started anew at any moment.
// The engine has one queue for the room. It shows the first edit of a message that waits, and one that was refused in place of
// all else. After most refusals it sends nothing more in the room until it's told to let go of that one, or to try it again.

const ROOM = '!r:x'
const IDS = ['$x', '$y'] as const
type Id = typeof IDS[number]
const step = fc.record({
  act: fc.constantFrom(...(['edit', 'edit', 'edit', 'handOver', 'handOver', 'sendOut', 'sendOut', 'respond', 'respond', 'respond', 'hear', 'hear', 'hear', 'breakOff', 'elsewhere', 'openThread', 'later', 'restart'] as const)),
  id: fc.constantFrom<Id>('$x', '$x', '$y'),
  /** Whether the engine, or the server, takes it. */
  ok: fc.integer({min: 0, max: 2}).map(n => n > 0),
  /** Whether the engine goes on after a refusal, as it does after a 403. */
  goesOn: fc.boolean(),
  /** People go back to what a message said before. */
  text: fc.constantFrom('0', '1', '2', null),
  /** Whether anybody looks after that. */
  looks: fc.boolean(),
})
interface Queued {id: string; about: Id; text: string; isOut: boolean; isRefused: boolean; goesOn: boolean}

fuzz('shows what was typed last here as long as that waits, and names exactly what was refused, whenever achat is started anew', 300, fc.asyncProperty(
  fc.array(step, {maxLength: 40}), fc.boolean(), async (steps, isCaption) => {
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    localStorage.clear()
    const settle = async () => {
      await new Promise<void>(resolve => { setImmediate(resolve) })
      await vi.advanceTimersByTimeAsync(0)
    }
    const contentOf = (text: string) => (isCaption ? {kind: 'image', filename: 'a.jpg', caption: text, html: null, edited: true} : {kind: 'message', msgtype: 'text', body: text, html: text, edited: true, jumbo: null})
    const onServer: Record<Id, string> = {$x: '0', $y: '0'}
    let queue: Queued[] = []
    let made = 0
    const engineSays = (about: Id) => (queue.findLast(one => one.about === about && one.isRefused) ?? queue.find(one => one.about === about))?.text ?? onServer[about]
    const own = (about: Id): TimelineItemView => item(about, {event_id: about, is_own: true, sender: '@me:x', content: contentOf(engineSays(about))})
    /** What the page hasn't heard yet. */
    let news: EditNews[] = []
    const tell = ({id, about}: Queued, fate: EditNews['fate']) => void news.push({roomId: ROOM, messageId: about, transactionId: id, fate})

    const start = async () => {
      const answers = createAnswers()
      const {later} = answers
      const lists = new Map<number, readonly Id[]>()
      const say = () => lists.forEach((ids, subscription) => emit({type: 'timeline_diff', subscription, diffs: ids.map((id, index) => ({op: 'set', index, value: own(id)}))}))
      /** Done within the engine, so sooner than anything from the server. A start in between can still cut them off. */
      const calls: (() => void)[] = []
      const withQueued = (act: (id: string) => void) => ({transaction_id: id}: {transaction_id: string}) => new Promise<true>(resolve => {
        calls.push(() => {
          act(id)
          say()
          resolve(true)
        })
      })
      const {engine, emit, tellOfEdit} = fakeEngine({
        account: {setReadReceipts: async () => null}, members: {list: async () => []},
        messages: {
          edit: ({body, event_id: about}: {body: string; event_id: Id}) => later(() => {
            queue.push({id: `edit ${++made}`, about, text: body, isOut: false, isRefused: false, goesOn: true})
            say()
            return null
          }),
          cancelSend: withQueued(id => { queue = queue.filter(one => one.id !== id) }),
          retrySend: withQueued(id => queue.forEach(one => { if (one.id === id) one.isRefused = false })),
        },
        timeline: {
          subscribeRoomList: async () => ({subscription: 0}), unsubscribe: async () => null, listThreads: async () => ({roots: [], next_batch: null}),
          subscribe: async ({focus}: {focus?: object}) => {
            const [subscription, ids] = focus ? [2, ['$x'] as const] : [1, IDS]
            lists.set(subscription, ids)
            return {subscription, items: ids.map(own)}
          },
        },
      })
      queue.forEach(one => { one.isOut = false })
      const chat = createEngineChat(engine, {userId: '@me:x', deviceId: 'D'})
      chat.messages(ROOM)
      await settle()
      return {chat, say, tellOfEdit, answers, calls, thread: chat.threads.in(ROOM, '$x'), hasThread: () => lists.has(2), messages: new Map(chat.messages(ROOM).map(message => [message.eventId, message]))}
    }
    let app = await start()

    /** What was typed since the start, as long as nothing was heard of it or anything later. */
    let typed: {about: Id; text: string}[] = []
    /** What someone has to decide about, unless something newer is on its way. */
    const refused = new Map<Id, string>()
    /** Everything that was typed, by message, and which the server has decided about as far as achat has heard. */
    const history: {about: Id; text: string; id: string | null}[] = []
    /** An answer just came, and it takes a moment until the screen goes by it. */
    let isUnsettled = false

    const hear = () => {
      const one = news.shift()
      if (!one) return
      app.tellOfEdit(one)
      if (one.fate === 'sending') return
      const about = one.messageId as Id
      const mine = history.filter(edit => edit.about === about)
      const at = mine.findIndex(({id}) => id === one.transactionId)
      const {text} = mine[at]
      if (one.fate === 'accepted') refused.delete(about)
      else refused.set(about, text)
      const over = new Set(mine.slice(0, at + 1))
      history.splice(0, Infinity, ...history.filter(edit => !over.has(edit)))
      typed = typed.filter(edit => !over.has(edit as never))
      isUnsettled = true
    }
    const respond = (ok: boolean, goesOn: boolean) => {
      const one = queue.find(({isOut}) => isOut)
      if (!one) return
      one.isOut = false
      if (ok) {
        onServer[one.about] = one.text
        queue = queue.filter(other => other !== one)
      } else Object.assign(one, {isRefused: true, goesOn})
      app.say()
      tell(one, ok ? 'accepted' : 'refused')
    }
    const sendOut = () => {
      if (queue.some(({isOut, isRefused, goesOn}) => isOut || (isRefused && !goesOn))) return
      const one = queue.find(({isRefused}) => !isRefused)
      if (!one) return
      one.isOut = true
      tell(one, 'sending')
      while (news.length) hear() // long before there's an answer
    }
    const restart = async () => {
      app.chat.dispose()
      news = []
      typed = []
      // What the engine didn't get is the text box's to keep.
      history.splice(0, Infinity, ...history.filter(({id}) => id !== null))
      app = await start()
    }
    const textIn = (list: typeof app.chat | typeof app.thread, about: Id) => {
      const {body, caption, content} = list.messages(ROOM).find(({eventId}) => eventId === about)!
      expect(content[isCaption ? 'caption' : 'body'], 'both say the same').toBe(isCaption ? caption : body)
      return isCaption ? caption : body
    }
    const look = async () => {
      if (isUnsettled) await vi.advanceTimersByTimeAsync(1000)
      for (const about of IDS) {
        const expected = typed.findLast(edit => edit.about === about)?.text ?? engineSays(about)
        for (const list of app.hasThread() && about === '$x' ? [app.chat, app.thread] : [app.chat]) expect(textIn(list, about)).toBe(expected)
      }
      isUnsettled = false
    }
    const checkNamed = () => {
      const isNewer = (about: Id) => history.some(edit => edit.about === about)
      expect(Object.fromEntries(app.chat.outbox.failed(ROOM).map(({eventId, body}) => [eventId, body]))).toEqual(Object.fromEntries([...refused].filter(([about]) => !isNewer(about))))
    }

    const finishCalls = async () => {
      app.calls.splice(0).forEach(call => call())
      await settle()
    }

    for (const [nr, {act, id: about, ok, goesOn, text, looks}] of steps.entries()) {
      if (act !== 'restart') await finishCalls()
      if (act === 'edit') {
        const edit = {about, text: text ?? `new ${nr}`, id: null as string | null}
        typed.push(edit)
        history.push(edit)
        const forget = () => {
          typed = typed.filter(other => other !== edit)
          if (history.includes(edit)) history.splice(history.indexOf(edit), 1)
        }
        app.chat.changes[isCaption ? 'setCaption' : 'edit'](app.messages.get(about)!, {body: edit.text}).then(() => {}, forget)
      } else if (act === 'handOver') {
        const before = made
        app.answers.answer(0, ok)
        if (made > before) history.find(edit => edit.id === null && edit.about === queue.at(-1)!.about)!.id = `edit ${made}`
      } else if (act === 'sendOut') sendOut()
      else if (act === 'respond') respond(ok, goesOn)
      else if (act === 'hear') hear()
      else if (act === 'breakOff') queue.forEach(one => { one.isOut = false })
      else if (act === 'elsewhere') {
        onServer[about] = text ?? `new ${nr}`
        app.say()
      } else if (act === 'openThread') app.thread.messages(ROOM)
      else if (act === 'restart') await restart()
      else if (!app.answers.isOpen()) await vi.advanceTimersByTimeAsync(60_000)
      await settle()
      if (looks) {
        await finishCalls()
        await look()
      }
      checkNamed()
    }

    // Whatever was cut off, after one more start all of it goes out.
    await restart()
    for (let i = 0; i < 200 && (queue.length || news.length || app.calls.length); i++) {
      await finishCalls()
      sendOut()
      respond(true, true)
      while (news.length) hear()
      await settle()
    }
    await finishCalls()
    expect(queue, 'nothing is held up').toEqual([])
    await look()
    for (const about of IDS) expect(textIn(app.chat, about)).toBe(onServer[about])
    checkNamed()
    app.chat.dispose()
    vi.useRealTimers()
  }))

beforeEach(() => localStorage.clear())
const tick = () => new Promise<void>(resolve => { setImmediate(resolve) })
const own = (text: string, over: object = {}) => item('1', {event_id: '$x', is_own: true, sender: '@me:x', content: {kind: 'message', msgtype: 'text', body: text, html: text, edited: true, jumbo: null, ...over}})
const setUp = async (edit: () => Promise<null> = async () => null) => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  onTestFinished(() => void vi.useRealTimers())
  const cancelSend = vi.fn(async () => true)
  const reply = item('9', {in_reply_to: {event_id: '$x'}, thread_root: '$x'})
  const {engine, emit, tellOfEdit} = fakeEngine({
    account: {setReadReceipts: async () => null}, members: {list: async () => []}, messages: {edit, cancelSend},
    timeline: {
      eventSource: () => new Promise(() => {}),
      subscribeRoomList: async () => ({subscription: 0}), unsubscribe: async () => null, listThreads: async () => ({roots: [], next_batch: null}),
      subscribe: async ({focus}: {focus?: object}) => (focus ? {subscription: 2, items: [reply]} : {subscription: 1, items: [own('A'), item('2')]}),
    },
  })
  const chat = createEngineChat(engine, {userId: '@me:x', deviceId: 'D'})
  onTestFinished(chat.dispose)
  const thread = chat.threads.in(ROOM, '$x')
  chat.messages(ROOM)
  thread.messages(ROOM)
  await tick()
  const set = (index: number, value: TimelineItemView) => emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'set', index, value}]})
  return {
    chat, thread, set, cancelSend, first: () => chat.messages(ROOM)[0], change: (body: string) => chat.changes.edit(chat.messages(ROOM)[0], {body}),
    /** Each request for an edit has its own `id`, unless it's the same edit again. */
    server: (id: string, ...fates: ('sending' | 'accepted' | 'refused')[]) => fates.forEach(fate => tellOfEdit({roomId: ROOM, messageId: '$x', transactionId: id, fate})),
  }
}

it('looks as it will once it’s sent, and the same object stays as long as nothing about it changes', async () => {
  const {first, thread, set, change} = await setUp()
  await change('at **8**')
  expect(first()).toMatchObject({body: 'at **8**', edited: true, content: {html: 'at <strong>8</strong>'}})
  expect(thread.messages(ROOM)[0].replyTo?.text, 'a quote of it in a thread').toBe('at **8**')
  const before = first()
  set(1, item('2', {timestamp: 6}))
  expect(first()).toBe(before)
})

it('says for a moment longer what was typed, because the engine does so only after the server has it', async () => {
  const {first, change, server, set} = await setUp()
  await change('B')
  expect(first().isChanging, 'as long as others don’t have it').toBe(true)
  server('b', 'sending', 'accepted')
  expect(first()).toMatchObject({body: 'B', isChanging: false})
  set(0, own('B', {jumbo: 1}))
  await vi.advanceTimersByTimeAsync(1000)
  expect(first().content.jumbo, 'as the engine says it').toBe(1)
})

it('ends if the server refuses it, and keeps the words on the device before the engine lets go of them', async () => {
  const {first, change, server, cancelSend} = await setUp()
  await change('B')
  let letGo = () => {}
  cancelSend.mockImplementationOnce(() => {
    expect(JSON.stringify(localStorage)).toContain('\\"body\\":\\"B\\"')
    return new Promise((_, reject) => { letGo = () => reject(new Error('too late')) })
  })
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
  server('b', 'sending', 'refused')
  await tick()
  expect(cancelSend).toHaveBeenCalledExactlyOnceWith({room_id: ROOM, transaction_id: 'b'})
  letGo()
  await tick()
  expect(first().body).toBe('A')
  expect(warn).toHaveBeenCalled()
})

describe('a refused one', () => {
  const refuse = async (edit?: () => Promise<null>) => {
    const all = await setUp(edit)
    await all.change('at **8**')
    all.server('b', 'sending', 'refused')
    await tick()
    return {...all, failed: () => all.chat.outbox.failed(ROOM)}
  }

  it('is among what wasn’t sent, also after a restart, until someone gives it up', async () => {
    const {failed} = await refuse()
    expect(failed()).toMatchObject([{eventId: '$x', body: 'at **8**', status: 'failed', notSentBecause: 'The server refused it'}])
    const {chat} = await setUp()
    const [again] = chat.outbox.failed(ROOM)
    expect([again.body, chat.outbox.refusedText(again)?.body, chat.outbox.failed('!other:x')]).toEqual(['at **8**', 'at **8**', []])
    await chat.outbox.drop(again)
    expect(chat.outbox.failed(ROOM)).toEqual([])
    expect((await setUp()).chat.outbox.failed(ROOM)).toEqual([])
  })

  it('can be sent again as the same change, and stays if the engine doesn’t take that', async () => {
    const edit = vi.fn(async () => null)
    const {chat, failed, first} = await refuse(edit)
    edit.mockRejectedValueOnce(new Error('It’s closed.'))
    await expect(chat.outbox.retry(failed()[0])).rejects.toThrow('closed')
    expect(failed()).toHaveLength(1)
    await chat.outbox.retry(failed()[0])
    expect(edit).toHaveBeenLastCalledWith(expect.objectContaining({event_id: '$x', body: 'at **8**', formatted: expect.stringContaining('<strong>') as string}))
    expect([failed(), first().body]).toEqual([[], 'at **8**'])
  })

  it('copes with what another version of achat has kept', async () => {
    const good = {body: 'B', state: 'refused', at: Date.now()}
    const message = {id: '1', eventId: '$x', roomId: ROOM, senderId: '@me:x'}
    const odd = [
      {...good, message: {...message, eventId: '$0'}}, {...good, message: {...message, eventId: '$1'}, mentions: [{userId: 3}, null]},
      null, 3, {}, {...good, message, body: 3}, {...good, message: null}, {...good, message: {id: '1', roomId: ROOM}}, {...good, message, at: 'x'},
    ]
    for (const [i, value] of odd.entries()) localStorage.setItem(`achat.draft @me:x changes $${i}`, JSON.stringify([value]))
    localStorage.setItem('achat.draft @me:x changes $x', '{}')
    const {chat} = await setUp()
    expect(chat.outbox.failed(ROOM).map(({body}) => body)).toEqual(['B', 'B'])
  })

  it('goes with its message when that’s deleted', async () => {
    const {set, first, failed} = await refuse()
    set(0, item('1', {event_id: '$x', is_own: true, sender: '@me:x', content: {kind: 'redacted'}}))
    first()
    expect(failed()).toEqual([])
    expect(Object.keys(localStorage).filter(key => key.includes(' changes '))).toEqual([])
  })

  it('stays on the device until the engine has let go of it, also if the message is deleted', async () => {
    const {set, first, change, server, cancelSend} = await setUp()
    let letGo = () => {}
    cancelSend.mockReturnValueOnce(new Promise(resolve => { letGo = () => resolve(true) }))
    await change('B')
    server('b', 'sending', 'refused')
    set(0, item('1', {event_id: '$x', is_own: true, sender: '@me:x', content: {kind: 'redacted'}}))
    first()
    const kept = () => Object.keys(localStorage).filter(key => key.includes(' changes ')).length
    expect(kept(), 'or the room would stay blocked after a restart').toBe(1)
    letGo()
    await tick()
    first()
    expect(kept()).toBe(0)
  })

  it('isn’t sent again over what the message says by now, or when that isn’t known', async () => {
    const {chat, set, failed, first} = await refuse()
    expect(chat.outbox.canRetry(failed()[0])).toBe(true)
    set(0, own('from another device'))
    first()
    expect(chat.outbox.canRetry(failed()[0])).toBe(false)
    await expect(chat.outbox.retry(failed()[0])).rejects.toThrow('something else')
    set(0, own('A'))
    expect(chat.outbox.canRetry(failed()[0])).toBe(true)
    set(0, item('7'))
    expect(chat.outbox.canRetry(failed()[0]), 'it isn’t loaded').toBe(false)
  })

  it('is let go of after a restart if achat ended before that', async () => {
    const all = await setUp()
    await all.change('B')
    all.cancelSend.mockReturnValueOnce(new Promise(() => {}))
    all.server('b', 'sending', 'refused')
    await tick()
    all.chat.dispose()
    const {cancelSend} = await setUp()
    expect(cancelSend).toHaveBeenCalledExactlyOnceWith({room_id: ROOM, transaction_id: 'b'})
    await tick()
    expect((await setUp()).cancelSend, 'and then no more').not.toHaveBeenCalled()
  })
})

it('doesn’t take news of another edit for its own', async () => {
  const {first, change, server, cancelSend} = await setUp()
  server('from before', 'sending')
  await change('B')
  server('from before', 'sending', 'refused')
  expect([first().body, cancelSend.mock.calls.length]).toEqual(['B', 0])
  await change('C')
  server('b', 'sending', 'sending', 'accepted', 'accepted')
  await vi.advanceTimersByTimeAsync(1000)
  expect(first()).toMatchObject({body: 'C', isChanging: true})
  server('c', 'sending', 'refused')
  await tick()
  expect(first().body).toBe('A')
})

it('ends if the engine never takes it', async () => {
  const {first, change} = await setUp(() => new Promise(() => {}))
  void change('B')
  expect(first().body).toBe('B')
  await vi.advanceTimersByTimeAsync(30_000)
  expect(first()).toMatchObject({body: 'A', isChanging: false})
})

it('still knows an edit that was given up when it’s sent after all', async () => {
  let take = () => {}
  const {first, change, server, cancelSend} = await setUp(vi.fn(async () => null).mockReturnValueOnce(new Promise(resolve => { take = () => resolve(null) })))
  void change('B')
  await vi.advanceTimersByTimeAsync(30_000)
  take()
  await tick()
  await change('C')
  server('b', 'sending', 'accepted')
  server('c', 'sending', 'refused')
  await tick()
  expect(cancelSend).toHaveBeenCalledExactlyOnceWith({room_id: ROOM, transaction_id: 'c'})
  expect(first().body).toBe('A')
})

it('counts two answers that come at once as two', async () => {
  const {first, change, server} = await setUp()
  await change('B')
  await change('C')
  server('b', 'sending', 'accepted')
  server('c', 'sending', 'accepted')
  await vi.advanceTimersByTimeAsync(1000)
  expect(first().body, 'the engine’s word').toBe('A')
})

it('isn’t what the engine sends while the edit still has something to look up', async () => {
  const {set, change, server, cancelSend} = await setUp()
  set(0, own('@room A'))
  void change('@room B') // whether everyone was told before
  await tick()
  server('from before', 'sending')
  await vi.advanceTimersByTimeAsync(4000)
  server('b', 'sending', 'refused')
  expect(cancelSend).toHaveBeenCalledExactlyOnceWith({room_id: ROOM, transaction_id: 'b'})
})

describe('after a restart', () => {
  /** Typed without a connection, before. */
  const restart = async (...typed: string[]) => {
    const before = await setUp()
    for (const each of typed) await before.change(each)
    before.chat.dispose()
    const now = await setUp()
    return {...now, failed: () => now.chat.outbox.failed(ROOM).map(({body}) => body)}
  }

  it('leaves it to the engine what shows of an edit from before, and still gives its words back', async () => {
    const {first, server, cancelSend, failed} = await restart('B')
    expect(first()).toMatchObject({body: 'A', isChanging: false})
    server('b', 'sending', 'refused')
    expect([failed(), cancelSend.mock.calls]).toEqual([['B'], [[{room_id: ROOM, transaction_id: 'b'}]]])
  })

  it('takes neither of two for the one that was typed since', async () => {
    const {first, server, change, cancelSend, failed} = await restart('B', 'C')
    await change('D')
    server('b', 'sending', 'accepted')
    server('c', 'sending', 'refused')
    await vi.advanceTimersByTimeAsync(1000)
    expect(cancelSend).toHaveBeenCalledExactlyOnceWith({room_id: ROOM, transaction_id: 'c'})
    expect([first().body, first().isChanging, failed()]).toEqual(['D', true, []])
    server('d', 'sending', 'refused')
    await tick()
    expect([first().body, failed()]).toEqual(['A', ['D']])
  })

  it('knows one again that was already on its way', async () => {
    const before = await setUp()
    await before.change('B')
    before.server('b', 'sending')
    before.chat.dispose()
    const {chat, change, server} = await setUp()
    await change('C')
    server('b', 'sending', 'refused')
    expect(chat.outbox.failed(ROOM), 'C is newer').toEqual([])
    server('c', 'sending', 'refused')
    expect(chat.outbox.failed(ROOM).map(({body}) => body)).toEqual(['C'])
  })

  it('isn’t confused by one whose answer nobody heard, and forgets it', async () => {
    const before = await setUp()
    await before.change('B')
    before.server('b', 'sending') // and the engine has done with it when achat ends
    before.chat.dispose()
    const {change, server} = await setUp()
    await change('C')
    server('c', 'sending', 'accepted')
    expect(Object.keys(localStorage).filter(key => key.includes(' changes '))).toEqual([])
    const again = await setUp()
    await again.change('D')
    again.server('d', 'sending')
    again.chat.dispose()
    vi.spyOn(Date, 'now').mockReturnValue(Date.now() + 8 * 24 * 60 * 60 * 1000)
    onTestFinished(() => void vi.restoreAllMocks())
    await (await setUp()).change('E')
    expect(JSON.stringify(localStorage)).not.toContain('\\"body\\":\\"D\\"')
  })
})

it('keeps only the newest of two that are refused at once', async () => {
  const {chat, first, change, server} = await setUp()
  await change('B')
  await change('C')
  server('b', 'sending', 'refused')
  server('c', 'sending', 'refused')
  await tick()
  expect(first().body).toBe('A')
  expect(chat.outbox.failed(ROOM).map(({body}) => body)).toEqual(['C'])
})

it('ends with a later one that got through, if nothing was heard of it', async () => {
  const {first, change, server} = await setUp()
  await change('B')
  await change('C')
  server('b', 'sending')
  server('c', 'sending', 'accepted')
  await vi.advanceTimersByTimeAsync(1000)
  expect(first(), 'the engine’s word').toMatchObject({body: 'A', isChanging: false})
})

it('has no words to keep when a file’s text was to go, which is there again', async () => {
  const {chat, set, server} = await setUp()
  set(0, item('1', {event_id: '$x', is_own: true, sender: '@me:x', content: {kind: 'image', filename: 'a.jpg', caption: 'A', html: null, edited: false}}))
  await chat.changes.setCaption(chat.messages(ROOM)[0], null)
  expect(chat.messages(ROOM)[0].caption).toBeNull()
  server('b', 'sending', 'refused')
  await tick()
  expect([chat.messages(ROOM)[0].caption, chat.outbox.failed(ROOM)]).toEqual(['A', []])
})

it('keeps nothing of a transcript, which can be made again', async () => {
  const {chat, set, server} = await setUp()
  set(0, item('1', {event_id: '$x', is_own: true, sender: '@me:x', content: {kind: 'audio', filename: 'a.ogg', caption: null, html: null, edited: false}}))
  expect(await chat.changes.addCaption(chat.messages(ROOM)[0], {body: 'hello'})).toBe(true)
  server('b', 'sending', 'refused')
  await tick()
  expect(chat.outbox.failed(ROOM)).toEqual([])
})

it('doesn’t put words into a deleted message', async () => {
  const {first, change, set} = await setUp()
  await change('B')
  set(1, item('2', {thread_root: '$x'})) // so it shows that something was there
  set(0, item('1', {event_id: '$x', is_own: true, sender: '@me:x', content: {kind: 'redacted'}}))
  expect(first()).toMatchObject({kind: 'deleted', body: '', edited: false, content: {kind: 'redacted'}})
  expect(first().content).not.toHaveProperty('body')
})
