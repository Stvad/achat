import fc from 'fast-check'
import {beforeEach, describe, expect, it, onTestFinished, vi} from 'vitest'
import type {EditNews} from '@/engine/editWatch'
import type {TimelineItemView} from '@/engine/generated/protocol'
import {EngineError} from '@/engine/engine'
import {createAnswers, fuzz} from '@/fuzz.testing'
import {fakeEngine, item} from './engine.testing'
import {createEngineChat} from './engineChat'

// Two messages in one room, edited here again and again, and on another device, while the server refuses some, the person drops
// or deletes, and achat is started anew at any moment. The engine has one queue for the room. It shows the first edit of a
// message that waits, and one that was refused in place of all else. After most refusals it sends nothing more in the room until
// it's told to let go of that one. What the page asks of the engine can take longer than a request.

const ROOM = '!r:x'
const JOINED = {type: 'room_list_diff', subscription: 0, diffs: [{op: 'reset', values: [{room_id: ROOM, state: 'joined', room_kind: 'room', direct_targets: [], tags: [], counts: {}, notification: {room: null, default: 'all'}, latest_event: null}]}]}
const IDS = ['$x', '$y'] as const
type Id = typeof IDS[number] | '$z'
const step = fc.record({
  act: fc.constantFrom(...(['edit', 'edit', 'edit', 'handOver', 'handOver', 'sendOut', 'sendOut', 'respond', 'respond', 'respond', 'hear', 'hear', 'hear', 'finishCall', 'finishCall', 'breakOff', 'elsewhere', 'openThread', 'wait', 'restart', 'decide', 'delete'] as const)),
  id: fc.constantFrom<typeof IDS[number]>('$x', '$x', '$y'),
  /** Whether the engine, or the server, takes it. */
  ok: fc.integer({min: 0, max: 2}).map(n => n > 0),
  /** Whether the engine goes on after a refusal, as it does after a 403. */
  goesOn: fc.boolean(),
  /** People go back to what a message said before. */
  text: fc.constantFrom('0', '1', '2', null),
  /** Whether anybody looks after that. */
  looks: fc.boolean(),
})
interface Typed {nr: number; about: Id; text: string; id: string | null; run: number; fate: null | 'accepted' | 'refused'; isHeard: boolean; isDecided: boolean; wasSaid: boolean; isOver: boolean}
interface Queued {edit: Typed; id: string; isOut: boolean; isRefused: boolean; goesOn: boolean; isCancelled: boolean}

fuzz('loses no words, sends none over newer ones, and leaves no room blocked, whenever achat is started anew', 400, fc.asyncProperty(
  fc.array(step, {maxLength: 40}), fc.boolean(), async (steps, isCaption) => {
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    localStorage.clear()
    const settle = async () => {
      await new Promise<void>(resolve => { setImmediate(resolve) })
      await vi.advanceTimersByTimeAsync(0)
    }
    const contentOf = (text: string) => (isCaption ? {kind: 'image', filename: 'a.jpg', caption: text, html: null, edited: true} : {kind: 'message', msgtype: 'text', body: text, html: text, edited: true, jumbo: null})
    const onServer: Record<Id, string | null> = {$x: '0', $y: '0', $z: '0'}
    const typed: Typed[] = []
    let queue: Queued[] = []
    let run = 0
    const engineSays = (about: Id) => onServer[about] === null ? null : (queue.findLast(one => one.edit.about === about && one.isRefused) ?? queue.find(one => one.edit.about === about && !one.isCancelled))?.edit.text ?? onServer[about]
    const own = (about: Id): TimelineItemView => {
      const text = engineSays(about)
      return item(about, {event_id: about, is_own: true, sender: '@me:x', content: text === null ? {kind: 'redacted'} : contentOf(text)})
    }
    /** What the page hasn't heard yet. It does before an answer that the engine gave after that. */
    let news: EditNews[] = []
    const tell = ({id, edit: {about}}: Queued, fate: EditNews['fate']) => void news.push({roomId: ROOM, messageId: about, transactionId: id, fate})
    /** Which edits the server took, in that order. */
    const taken: Typed[] = []

    const start = async () => {
      const answers = createAnswers()
      const lists = new Map<number, readonly Id[]>()
      const say = () => lists.forEach((ids, subscription) => emit({type: 'timeline_diff', subscription, diffs: ids.map((id, index) => ({op: 'set', index, value: own(id)}))}))
      const calls: ((works?: boolean) => void)[] = []
      const {engine, emit, tellOfEdit} = fakeEngine({
        account: {setReadReceipts: async () => null}, members: {list: async () => []},
        messages: {
          edit: ({body, event_id: about}: {body: string; event_id: Id}) => answers.later(() => {
            const edit = typed.find(edit => edit.about === about && edit.id === null && !edit.isDecided && edit.run === run && edit.text === body)!
            while (news.length) hear()
            edit.id = `edit ${edit.nr}`
            queue.push({edit, id: edit.id, isOut: false, isRefused: false, goesOn: true, isCancelled: false})
            say()
            return null
          }),
          cancelSend: ({transaction_id: id}: {transaction_id: string}) => new Promise((resolve, reject) => calls.push((works = true) => {
            while (news.length) hear()
            if (!works) return reject(new Error('it failed'))
            const one = queue.find(one => one.id === id)
            if (!one) return reject(new EngineError('messages.cancel_send', '{"code":"unknown_local_echo"}'))
            if (one.isOut) one.isCancelled = true // and what was sent is taken back
            else queue = queue.filter(other => other !== one)
            resolve(true)
            setImmediate(say) // The engine says so before the message does.
          })),
        },
        timeline: {
          subscribeRoomList: async () => ({subscription: 0}), unsubscribe: async () => null, listThreads: async () => ({roots: [], next_batch: null}),
          subscribe: async ({focus}: {focus?: object}) => {
            const [subscription, ids] = focus ? [2, ['$x'] as const] : [1, [...IDS, '$z'] as const]
            lists.set(subscription, ids)
            return {subscription, items: ids.map(own)}
          },
        },
      })
      Object.assign(engine, {onRoomsAnswered: (hear: (is: boolean) => void) => { hear(true); return () => {} }})
      queue.forEach(one => { one.isOut = false })
      const chat = createEngineChat(engine, {userId: '@me:x', deviceId: 'D'})
      emit(JOINED)
      chat.messages(ROOM)
      await settle()
      return {chat, say, tellOfEdit, answers, calls, thread: chat.threads.in(ROOM, '$x'), hasThread: () => lists.has(2)}
    }
    let app = await start()
    const failed = () => app.chat.outbox.failed(ROOM)
    const newest = (about: Id) => typed.findLast(edit => edit.about === about && (edit.id !== null || edit.run === run))

    /** With those typed before it for the same message. */
    const upTo = ({about, nr}: Typed) => typed.filter(edit => edit.about === about && edit.nr <= nr)

    const hear = () => {
      const one = news.shift()
      if (!one) return
      app.tellOfEdit(one)
      if (one.fate === 'sending') return
      const answered = typed.find(({id}) => id === one.transactionId)!
      upTo(answered).forEach(edit => {
        edit.isHeard = true
        // Not the answered one itself: the engine may take it back again, and `fate` says so.
        edit.isOver ||= one.fate === 'accepted' && edit !== answered
      })
    }
    const respond = (ok: boolean, goesOn: boolean) => {
      const one = queue.find(({isOut}) => isOut)
      if (!one) return
      one.isOut = false
      if (ok || one.isCancelled) queue = queue.filter(other => other !== one)
      // By the time there's an answer, the page has long heard of the request.
      while (news.length) hear()
      if (ok && !one.isCancelled) {
        if (onServer[one.edit.about] !== null) onServer[one.edit.about] = one.edit.text
        one.edit.fate = 'accepted'
        taken.push(one.edit)
      } else {
        one.edit.fate = 'refused'
        if (!ok) Object.assign(one, {isRefused: true, goesOn})
      }
      app.say()
      tell(one, ok ? 'accepted' : 'refused')
    }
    const sendOut = () => {
      if (queue.some(({isOut, isRefused, goesOn}) => isOut || (isRefused && !goesOn))) return
      const one = queue.find(({isRefused}) => !isRefused)
      if (!one) return
      one.isOut = true
      tell(one, 'sending')
    }
    const restart = async () => {
      app.chat.dispose()
      news = []
      run++
      app = await start()
    }
    const look = () => {
      for (const list of app.hasThread() ? [app.chat, app.thread] : [app.chat]) for (const {eventId, body, caption, content, isChanging} of list.messages(ROOM)) {
        const about = eventId as Id
        const last = newest(about)
        if (onServer[about] === null) continue
        expect(content[isCaption ? 'caption' : 'body'], 'both say the same').toBe(isCaption ? caption : body)
        if (last && !last.isHeard && last.run === run) expect([isCaption ? caption : body, isChanging], 'what was typed last').toEqual([last.text, true])
      }
      const named = failed()
      expect(new Set(named.map(({eventId}) => eventId)).size, 'one for each message').toBe(named.length)
      for (const {eventId, body} of named) {
        const about = eventId as Id
        const possible = typed.filter(edit => edit.about === about && edit.fate !== 'accepted' && !edit.isOver && !edit.isDecided && edit.id !== null)
        expect(possible.map(({text}) => text), 'only what nobody got, and nothing newer either').toContain(body)
      }
    }
    const type = (about: Id, text: string) => {
      const message = app.chat.messages(ROOM).find(({eventId}) => eventId === about)
      if (!message || onServer[about] === null) return
      const edit: Typed = {nr: typed.length, about, text, id: null, run, fate: null, isHeard: false, isDecided: false, wasSaid: false, isOver: false}
      typed.push(edit)
      app.chat.changes[isCaption ? 'setCaption' : 'edit'](message, {body: text}).catch(() => { edit.isHeard = edit.isDecided = true })
    }

    for (const [nr, {act, id: about, ok, goesOn, text, looks}] of steps.entries()) {
      if (act === 'edit') type(about, text ?? `new ${nr}`)
      else if (act === 'handOver') app.answers.answer(0, ok)
      else if (act === 'sendOut') sendOut()
      else if (act === 'respond') respond(ok, goesOn)
      else if (act === 'hear') hear()
      else if (act === 'finishCall') app.calls.shift()?.(ok)
      else if (act === 'breakOff') queue.forEach(one => { one.isOut = false })
      else if (act === 'elsewhere' && onServer[about] !== null) {
        onServer[about] = `elsewhere ${nr}`
        app.say()
      } else if (act === 'openThread') app.thread.messages(ROOM)
      else if (act === 'restart') await restart()
      else if (act === 'wait' && !app.answers.isOpen()) await vi.advanceTimersByTimeAsync(ok ? 1000 : 60_000)
      else if (act === 'decide') {
        const [message] = failed()
        if (message) {
          typed.filter(edit => edit.about === message.eventId).forEach(edit => { edit.isDecided = true })
          await app.chat.outbox.drop(message)
          expect(failed().map(({eventId}) => eventId), 'it doesn’t come back').not.toContain(message.eventId)
        }
      } else if (act === 'delete') {
        onServer[about] = null
        app.say()
      }
      typed.forEach(edit => { edit.wasSaid ||= edit.text === onServer[edit.about] })
      await settle()
      if (looks) look()
    }

    // After one more start all of it goes out. Something typed then shows that the engine is past what was there before.
    await restart()
    const finish = async () => {
      for (let i = 0; i < 100 && (queue.some(({isRefused}) => !isRefused) || news.length || app.calls.length || app.answers.isOpen() || !i); i++) {
        await app.answers.answerAll(settle)
        while (app.calls.length) app.calls.shift()!()
        sendOut()
        while (news.length) hear()
        respond(true, true)
        while (news.length) hear()
        await settle()
        look()
      }
    }
    await finish()
    await vi.advanceTimersByTimeAsync(40_000)
    await finish()
    type('$z', 'last')
    await finish()
    await vi.advanceTimersByTimeAsync(1000)
    await settle()
    taken.flatMap(upTo).forEach(edit => { edit.isOver = true }) // By now also what nobody heard.
    look()
    expect(queue, 'nothing is blocked').toEqual([])
    for (const about of IDS) {
      const last = newest(about)
      const line = failed().find(({eventId}) => eventId === about)
      if (last && onServer[about] !== null && last.fate !== 'accepted' && !last.isDecided && !last.wasSaid) expect(line?.body, `the words of ${last.nr}`).toBe(last.text)
      const sent = taken.filter(edit => edit.about === about).map(({nr}) => nr)
      expect(sent, 'none goes over a newer one').toEqual(sent.toSorted((one, other) => one - other))
      const shown = app.chat.messages(ROOM).find(({eventId}) => eventId === about)
      if (onServer[about] !== null) expect([isCaption ? shown?.caption : shown?.body, shown?.isChanging]).toEqual([onServer[about], false])
    }
    const kept = Object.entries(localStorage).filter(([key]) => key.includes(' changes ')).flatMap(([, value]) => JSON.parse(value as string) as object[])
    expect(kept, 'nothing else is left').toHaveLength(failed().length)
    app.chat.dispose()
    vi.useRealTimers()
  }))

/** Whose identity has changed since they were verified. The engine sends nothing to them. */
let changed: string[] = []
/** What finding that out has to wait for. */
let slowly: Promise<void> | null = null
beforeEach(() => {
  localStorage.clear()
  changed = []
  slowly = null
})
const kept = () => Object.keys(localStorage).filter(key => key.includes(' changes '))
const tick = () => new Promise<void>(resolve => { setImmediate(resolve) })
const own = (text: string, over: object = {}) => item('1', {event_id: '$x', is_own: true, sender: '@me:x', content: {kind: 'message', msgtype: 'text', body: text, html: text, edited: true, jumbo: null, ...over}})
const setUp = async (edit: () => Promise<null> = async () => null) => {
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  onTestFinished(() => void vi.useRealTimers())
  const cancelSend = vi.fn(async () => true)
  const retrySend = vi.fn(async () => null)
  const reply = item('9', {in_reply_to: {event_id: '$x'}, thread_root: '$x'})
  const {engine, emit, tellOfEdit} = fakeEngine({
    account: {setReadReceipts: async () => null}, messages: {edit, cancelSend, retrySend},
    members: {list: async () => { await slowly; return changed.map(user_id => ({user_id, display_name: null})) }, subscribe: async () => ({subscription: 3})},
    encryption: {status: () => new Promise(() => {}), userSecurity: async () => ({verification: 'unverified', verification_violation: true, devices: []})},
    timeline: {
      eventSource: () => new Promise(() => {}),
      subscribeRoomList: async () => ({subscription: 0}), unsubscribe: async () => null, listThreads: async () => ({roots: [], next_batch: null}),
      subscribe: async ({focus}: {focus?: object}) => (focus ? {subscription: 2, items: [reply]} : {subscription: 1, items: [own('A'), item('2')]}),
    },
  })
  const listening: ((is: boolean) => void)[] = []
  Object.assign(engine, {onRoomsAnswered: (hear: typeof listening[number]) => { listening.push(hear); return () => {} }})
  const chat = createEngineChat(engine, {userId: '@me:x', deviceId: 'D'})
  onTestFinished(chat.dispose)
  emit(JOINED)
  const thread = chat.threads.in(ROOM, '$x')
  chat.messages(ROOM)
  thread.messages(ROOM)
  await tick()
  const set = (index: number, value: TimelineItemView) => emit({type: 'timeline_diff', subscription: 1, diffs: [{op: 'set', index, value}]})
  return {
    chat, thread, set, emit, tellOfEdit, cancelSend, retrySend, 
    /** Longer than the engine takes to send what it has. */
    connect: async (ms = 30_000) => {
      listening.forEach(hear => hear(true))
      await vi.advanceTimersByTimeAsync(ms)
      if (ms < 30_000) listening.forEach(hear => hear(false))
    },
    failed: () => chat.outbox.failed(ROOM).map(({body}) => body),
    first: () => chat.messages(ROOM)[0], change: (body: string) => chat.changes.edit(chat.messages(ROOM)[0], {body}),
    /** Each request for an edit has its own `id`, unless it's the same edit again. */
    server: (id: string, ...fates: ('sending' | 'accepted' | 'refused')[]) => fates.forEach(fate => tellOfEdit({roomId: ROOM, messageId: '$x', transactionId: id, fate})),
  }
}

it('looks as it will once it’s sent, and the same object stays as long as nothing about it changes', async () => {
  const {first, thread, set, change} = await setUp()
  await change('at **8**')
  expect(first()).toMatchObject({body: 'at **8**', edited: true, content: {html: 'at <strong>8</strong>'}})
  expect(thread.messages(ROOM).at(-1)!.replyTo?.text, 'a quote of it in a thread').toBe('at 8')
  const before = first()
  set(1, item('2', {timestamp: 6}))
  expect(first()).toBe(before)
})

it('shows no preview of a link that the edit may have taken out', async () => {
  const {first, set, change} = await setUp()
  set(0, {...own('A'), bundled_link_previews: [{url: 'https://example.org/', title: 'A post', description: null, image: null}] as unknown as TimelineItemView['bundled_link_previews']})
  await tick()
  expect(first().linkPreviews).toHaveLength(1)
  await change('no link')
  expect(first()).toMatchObject({body: 'no link', linkPreviews: []})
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
    all.first()
    all.server('b', 'sending', 'refused')
    await tick()
    return {...all, messages: () => all.chat.outbox.failed(ROOM)}
  }

  it('is among what wasn’t sent, also after a restart, until someone gives it up', async () => {
    const {messages} = await refuse()
    expect(messages()).toMatchObject([{eventId: '$x', body: 'at **8**', status: 'failed', notSentBecause: 'The server refused it'}])
    const {chat} = await setUp()
    const [again] = chat.outbox.failed(ROOM)
    expect([again.body, chat.outbox.refusedText(again)?.body, chat.outbox.failed('!other:x')]).toEqual(['at **8**', 'at **8**', []])
    await chat.outbox.drop(again)
    expect(chat.outbox.failed(ROOM)).toEqual([])
    expect((await setUp()).chat.outbox.failed(ROOM)).toEqual([])
  })

  it('isn’t given up in place of an older one that somebody saw', async () => {
    const {chat, messages, change, server, failed} = await refuse()
    const [seen] = messages()
    await change('C')
    server('c', 'sending', 'refused')
    await tick()
    await expect(chat.outbox.drop(seen)).rejects.toThrow('isn’t waiting')
    expect(failed()).toEqual(['C'])
  })

  it('isn’t sent again, which could go over something newer', async () => {
    const {chat, messages} = await refuse()
    expect(chat.outbox.canRetry(messages()[0])).toBe(false)
  })

  it('copes with what another version of achat has kept', async () => {
    const good = {body: 'B', state: 'free'}
    const message = {id: '1', eventId: '$x', roomId: ROOM, senderId: '@me:x'}
    const odd = [
      {...good, message: {...message, eventId: '$0'}}, {...good, message: {...message, eventId: '$1'}, mentions: [{userId: 3}, null], transactionId: 3},
      null, 3, {}, {...good, message, body: 3}, {...good, message: null}, {...good, message: {id: '1', roomId: ROOM}}, {...good, message, state: 'x'},
    ]
    localStorage.setItem(`achat.draft @me:x changes ${ROOM}`, JSON.stringify(odd))
    localStorage.setItem('achat.draft @me:x changes !other:x', '{}')
    const {chat} = await setUp()
    expect(chat.outbox.failed(ROOM).map(({body}) => body)).toEqual(['B', 'B'])
  })

  it('goes with its message when that’s deleted', async () => {
    const {set, first, failed} = await refuse()
    set(0, item('1', {event_id: '$x', is_own: true, sender: '@me:x', content: {kind: 'redacted'}}))
    first()
    expect(failed()).toEqual([])
    expect(kept()).toEqual([])
  })

  it('stays on the device until the engine has let go of it, also if the message is deleted', async () => {
    const {set, first, change, server, cancelSend} = await setUp()
    let letGo = () => {}
    cancelSend.mockReturnValueOnce(new Promise(resolve => { letGo = () => resolve(true) }))
    await change('B')
    server('b', 'sending', 'refused')
    set(0, item('1', {event_id: '$x', is_own: true, sender: '@me:x', content: {kind: 'redacted'}}))
    first()
    expect(kept(), 'or the room would stay blocked after a restart').toHaveLength(1)
    letGo()
    await tick()
    first()
    expect(kept()).toEqual([])
  })

  it('is over once the message says it, such as from another device, but not while the engine goes on showing it', async () => {
    const {set, first, failed} = await refuse()
    set(1, item('2', {timestamp: 6}))
    set(0, own('at **8**', {jumbo: 1}))
    first()
    expect(failed()).toEqual(['at **8**'])
    set(0, own('A'))
    first()
    set(0, own('at **8**'))
    first()
    expect(failed()).toEqual([])
  })

  it('is over if the message says it by the next start', async () => {
    await refuse()
    const {set, first, failed} = await setUp()
    set(0, own('at **8**'))
    first()
    expect(failed()).toEqual([])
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

it('keeps the words of one that goes out just as the engine is told to let go of it, because the engine takes that back', async () => {
  const before = await setUp()
  await before.change('B')
  before.server('b', 'sending')
  before.chat.dispose()
  const {cancelSend, connect, server, failed} = await setUp()
  let letGo = () => {}
  cancelSend.mockReturnValueOnce(new Promise(resolve => { letGo = () => resolve(true) }))
  await connect()
  await tick()
  expect(cancelSend).toHaveBeenCalledExactlyOnceWith({room_id: ROOM, transaction_id: 'b'})
  server('b', 'sending')
  letGo()
  await tick()
  server('b', 'accepted')
  await vi.advanceTimersByTimeAsync(1000)
  expect(failed()).toEqual(['B'])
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
    return now
  }

  it('still says that others don’t have it, and gives the words back if it’s refused', async () => {
    const {first, server, cancelSend, failed, connect} = await restart('B')
    await connect()
    expect(first(), 'something else in the room can hold it up').toMatchObject({body: 'B', isChanging: true})
    server('b', 'sending', 'refused')
    expect([failed(), cancelSend.mock.calls]).toEqual([['B'], [[{room_id: ROOM, transaction_id: 'b'}]]])
  })

  /** The request for B went out before, and nobody heard the answer. */
  const restartWhileSending = async (...typed: string[]) => {
    const before = await setUp()
    for (const each of ['B', ...typed]) await before.change(each)
    before.server('b', 'sending')
    before.chat.dispose()
    return setUp()
  }

  it('asks the engine about one that it doesn’t send again: if it still has it, the server refused it', async () => {
    const {first, failed, cancelSend, connect} = await restartWhileSending()
    await connect(20_000)
    await vi.advanceTimersByTimeAsync(60_000)
    expect([first().isChanging, cancelSend.mock.calls], 'without a connection there’s nothing to tell').toEqual([true, []])
    await connect()
    expect(cancelSend).toHaveBeenCalledExactlyOnceWith({room_id: ROOM, transaction_id: 'b'})
    expect([failed(), first().isChanging]).toEqual([['B'], false])
  })

  it('and if not, it was sent', async () => {
    const {first, failed, cancelSend, connect} = await restartWhileSending()
    cancelSend.mockRejectedValueOnce(new EngineError('messages.cancel_send', '{"code":"unknown_local_echo"}'))
    await connect()
    expect([failed(), first().isChanging, kept()]).toEqual([[], false, []])
  })

  it('gives the engine the time to send it at the next start, too, if it couldn’t be asked', async () => {
    const before = await restartWhileSending()
    before.cancelSend.mockRejectedValueOnce(new Error('It’s closed.'))
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    await before.connect()
    before.chat.dispose()
    const {cancelSend, connect, failed} = await setUp()
    expect(cancelSend).not.toHaveBeenCalled()
    await connect()
    expect(failed()).toEqual(['B'])
  })

  it('doesn’t take one for refused that the engine holds back, because somebody there has a new identity', async () => {
    changed = ['@bea:x']
    const {chat, first, server, set, failed, cancelSend, connect} = await restartWhileSending()
    await connect()
    expect([first().isChanging, failed(), cancelSend.mock.calls]).toEqual([true, [], []])
    chat.identities.watch(ROOM)
    await tick()
    expect(chat.identities.mayWrite(ROOM), 'so achat asks').toBe(false)
    server('b', 'sending', 'accepted')
    set(0, own('B'))
    await vi.advanceTimersByTimeAsync(1000)
    expect([first().body, first().isChanging, kept()]).toEqual(['B', false, []])
  })

  it('nor one that goes out while that’s being found out', async () => {
    const {first, server, cancelSend, connect} = await restartWhileSending()
    const {promise, resolve} = Promise.withResolvers<void>()
    slowly = promise
    await connect()
    server('b', 'sending')
    resolve()
    await tick()
    expect([first().isChanging, cancelSend.mock.calls]).toEqual([true, []])
  })

  it('doesn’t let go of one that goes out again', async () => {
    const {first, server, cancelSend, connect} = await restartWhileSending()
    server('b', 'sending')
    await connect()
    expect([first().isChanging, cancelSend.mock.calls]).toEqual([true, []])
  })

  it('never sends a refused one after a newer one', async () => {
    const {server, cancelSend, retrySend, failed, connect} = await restartWhileSending('C')
    server('c', 'sending')
    expect(cancelSend, 'the engine passed over it').toHaveBeenCalledExactlyOnceWith({room_id: ROOM, transaction_id: 'b'})
    await tick()
    expect(failed(), 'C is on its way').toEqual([])
    server('c', 'accepted')
    await vi.advanceTimersByTimeAsync(1000)
    await connect()
    expect([failed(), kept()]).toEqual([[], []])
    expect(retrySend, 'B would go over C').not.toHaveBeenCalled()
  })

  it('takes one that never had a name for sent once anything typed since goes out in the room', async () => {
    const {first, chat, set, tellOfEdit} = await restart('B')
    set(1, item('2', {event_id: '$y', is_own: true, sender: '@me:x', content: {kind: 'message', msgtype: 'text', body: 'other', html: null, edited: false, jumbo: null}}))
    await chat.changes.edit(chat.messages(ROOM)[1], {body: 'C'})
    tellOfEdit({roomId: ROOM, messageId: '$y', transactionId: 'c', fate: 'sending'})
    expect(first()).toMatchObject({body: 'A', isChanging: false})
  })

  it('leaves only the newest of two that were refused, also if nobody heard of the second', async () => {
    const before = await setUp()
    await before.change('B')
    before.server('b', 'sending', 'refused')
    await tick()
    await before.change('C')
    before.server('c', 'sending')
    before.chat.dispose()
    const {failed, connect, chat} = await setUp()
    await connect()
    expect(failed()).toEqual(['C'])
    await chat.outbox.drop(chat.outbox.failed(ROOM)[0])
    expect([failed(), kept()], 'B doesn’t come back').toEqual([[], []])
  })

  it('still waits when something goes out in another room', async () => {
    const {first, chat, tellOfEdit, emit} = await restart('B')
    emit(JOINED)
    await chat.changes.edit({...first(), roomId: '!other:x', eventId: '$o'}, {body: 'C'})
    tellOfEdit({roomId: '!other:x', messageId: '$o', transactionId: 'c', fate: 'sending'})
    expect(first()).toMatchObject({body: 'B', isChanging: true})
  })

  it('and one that was sent just before the engine was to let go of it was sent', async () => {
    const {failed, cancelSend, connect} = await restartWhileSending()
    cancelSend.mockResolvedValueOnce(false)
    await connect()
    expect(failed()).toEqual([])
  })

  it('stays while the rooms aren’t loaded, so that none looks as if it was left', async () => {
    const before = await setUp()
    await before.change('B')
    before.server('b', 'sending', 'refused')
    await tick()
    before.chat.dispose()
    const {emit, connect, failed} = await setUp()
    emit({...JOINED, diffs: [{op: 'reset', values: []}]})
    await connect()
    expect(failed()).toEqual(['B'])
  })

  it('goes with a room that was left', async () => {
    const {emit, connect} = await restart('B')
    emit({...JOINED, diffs: [{op: 'reset', values: [{...JOINED.diffs[0].values[0], state: 'left'}]}]})
    await connect()
    expect(kept()).toEqual([])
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
})

it.each(['taken', 'sent'])('says so again if it’s %s after all, and gives the words back if it’s refused then', async how => {
  let take = () => {}
  const {first, change, server, failed} = await setUp(() => new Promise(resolve => { take = () => resolve(null) }))
  void change('B')
  await vi.advanceTimersByTimeAsync(30_000)
  expect(first().body).toBe('A')
  if (how === 'taken') take()
  else server('b', 'sending')
  await tick()
  expect(first()).toMatchObject({body: 'B', isChanging: true})
  server('b', 'sending', 'refused')
  await tick()
  expect(failed()).toEqual(['B'])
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

it('keeps no key of a file on the device', async () => {
  const {chat, set} = await setUp()
  set(0, item('1', {event_id: '$x', is_own: true, sender: '@me:x', content: {kind: 'image', filename: 'a.jpg', caption: 'A', html: null, edited: false, source: 'the key'}}))
  const message = chat.messages(ROOM)[0]
  const picture = {roomId: ROOM, address: 'the key', kind: message.kind, attachment: message.attachment, content: message.content}
  await chat.changes.setCaption({...message, replyTo: {id: '$q', state: 'known', senderName: 'Bea', text: 'Photo', picture, trustIssue: null}}, {body: 'B'})
  expect(kept()).toHaveLength(1)
  expect(JSON.stringify(localStorage)).not.toContain('the key')
})

it('doesn’t take the end of another edit for that of its own', async () => {
  const {change, server, failed, first} = await setUp()
  await change('B')
  server('from another achat', 'refused')
  expect([failed(), first().isChanging]).toEqual([[], true])
})

it('gives the words back also if they’re refused after the engine took too long', async () => {
  const {change, server, failed} = await setUp(() => new Promise(() => {}))
  void change('B')
  await tick()
  server('b', 'sending')
  await vi.advanceTimersByTimeAsync(30_000)
  server('b', 'refused')
  await tick()
  expect(failed()).toEqual(['B'])
})

it.each([false, true])('keeps nothing of a transcript, which can be made again (after a restart: %s)', async isRestarted => {
  let now = await setUp()
  now.set(0, item('1', {event_id: '$x', is_own: true, sender: '@me:x', content: {kind: 'audio', filename: 'a.ogg', caption: null, html: null, edited: false}}))
  expect(await now.chat.changes.addCaption(now.first(), {body: 'hello'})).toBe(true)
  if (isRestarted) {
    now.chat.dispose()
    now = await setUp()
  }
  now.server('b', 'sending', 'refused')
  await tick()
  expect(now.failed()).toEqual([])
})

it('keeps refused words when a transcript comes after them, once achat has forgotten that they were typed', async () => {
  const audio = item('1', {event_id: '$x', is_own: true, sender: '@me:x', content: {kind: 'audio', filename: 'a.ogg', caption: null, html: null, edited: false}})
  const before = await setUp()
  before.set(0, audio)
  await before.chat.changes.setCaption(before.first(), {body: 'typed'})
  before.server('b', 'sending', 'refused')
  await tick()
  before.chat.dispose()
  const {chat, set, server, first, failed} = await setUp()
  set(0, audio)
  expect(await chat.changes.addCaption(first(), {body: 'hello'})).toBe(true)
  server('c', 'sending', 'accepted')
  await vi.advanceTimersByTimeAsync(1000)
  expect(failed()).toEqual(['typed'])
})

it('doesn’t put words into a deleted message', async () => {
  const {first, change, set} = await setUp()
  await change('B')
  set(1, item('2', {thread_root: '$x'})) // so it shows that something was there
  set(0, item('1', {event_id: '$x', is_own: true, sender: '@me:x', content: {kind: 'redacted'}}))
  expect(first()).toMatchObject({kind: 'deleted', body: '', edited: false, content: {kind: 'redacted'}})
  expect(first().content).not.toHaveProperty('body')
})
