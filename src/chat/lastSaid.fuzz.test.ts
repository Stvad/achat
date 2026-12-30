import fc from 'fast-check'
import {expect, vi} from 'vitest'
import type {RoomListItemView} from '@/engine/generated/protocol'
import {createAnswers, fuzz, mostly} from '@/fuzz.testing'
import {remembered, type ChatCore} from './core'
import {fakeEngine, item} from './engine.testing'
import {createLastSaid} from './lastSaid'
import {toRoom} from './rooms'

// A room where people talk and a program works, which says each of its steps in passing. Messages are edited and deleted,
// the device misses some of them, and the engine answers late, in any order, or not at all.

const ROOM = '!r:x'
const step = fc.record({
  act: fc.constantFrom(...(['say', 'say', 'step', 'step', 'step', 'step', 'write', 'edit', 'delete', 'miss', 'hear', 'hear', 'hear', 'answer', 'answer', 'answer', 'answerAll', 'answerAll'] as const)),
  pick: fc.nat(1000),
  ok: mostly,
})
interface Event {id: string; kind: 'said' | 'step' | 'edit'; mine: boolean; text: string; about?: Event; isDeleted: boolean}

fuzz('shows the last thing that somebody said, whatever a program says after it', 300, fc.asyncProperty(fc.array(step, {maxLength: 40}), fc.array(fc.nat(1000), {minLength: 1, maxLength: 30}), async (steps, order) => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const answers = createAnswers()
  const settle = () => new Promise<void>(resolve => { setImmediate(resolve) })
  const events: Event[] = [{id: '$0', kind: 'said', mine: false, text: 'at first', isDeleted: false}]
  /** The first that's on the device without a gap up to the newest. */
  let from = 0
  let subscriptions = 0
  /** Of what's on the device, which are always answered soon. All others may ask the server. */
  let reads = 0

  const isShown = ({kind, isDeleted}: Event) => kind !== 'edit' && !isDeleted
  const isSaid = ({kind, isDeleted}: Event) => kind === 'said' && !isDeleted
  const editOf = (event: Event) => events.findLast(({about, isDeleted}) => about === event && !isDeleted)
  const textOf = (event: Event) => editOf(event)?.text ?? event.text
  const relationOf = ({kind, about}: Event) => {
    if (kind === 'step') return {rel_type: 'm.thread', event_id: '$0'}
    return about && {rel_type: 'm.replace', event_id: about.id}
  }
  const toRaw = (event: Event) => ({
    event_id: event.id, sender: event.mine ? '@me:x' : '@b:x',
    content: event.isDeleted ? {} : {msgtype: event.kind === 'step' ? 'm.notice' : 'm.text', body: event.text, 'm.relates_to': relationOf(event)},
  })
  const toItem = (event: Event) => item(event.id, {
    event_id: event.id, is_own: event.mine, timestamp: events.indexOf(event), thread_root: event.kind === 'step' ? '$0' : null,
    content: event.isDeleted ? {kind: 'redacted'} : {kind: 'message', msgtype: event.kind === 'step' ? 'notice' : 'text', body: textOf(event), html: textOf(event), edited: false},
  })
  const itemsFrom = (first: number) => events.slice(first).filter(({kind}) => kind !== 'edit').map(toItem)

  const {engine, emit} = fakeEngine({timeline: {
    events: ({limit}: {limit: number}) => {
      reads++
      return answers.later(() => events.slice(from).toReversed().slice(0, limit).map(toRaw)).finally(() => { reads-- })
    },
    eventItems: ({event_ids: [id]}: {event_ids: string[]}) => answers.later(() => events.filter(event => event.id === id).map(toItem)),
    subscribe: () => answers.later(() => ({subscription: ++subscriptions, items: itemsFrom(from), read_marker: null})),
    unsubscribe: async () => null,
    paginate: ({subscription}: {subscription: number}) => answers.later(() => {
      emit({type: 'timeline_diff', subscription, diffs: [{op: 'reset', values: itemsFrom(0)}]})
      return {reached_end: true, added: true}
    }),
  }})
  const lastSaid = createLastSaid({engine, userId: '@me:x', onDispose: () => {}} as unknown as ChatCore, () => { hasNews = true }, () => [])
  const summary = remembered(toRoom)
  let view!: RoomListItemView
  let listed!: Event
  /** The interface looks again only when it's told to. */
  let [hasNews, screen] = [false, '']
  /** The engine lists the room anew, with the newest message that isn't deleted, as its last edit has it. */
  const hear = () => {
    hasNews = true
    const last = listed = events.findLast(isShown)!
    const latest = editOf(last) ?? last
    view = {room_id: ROOM, display_name: 'Room', state: 'joined', direct_targets: [], tags: [], counts: {}, notification: {}, latest_event: {
      sender: last.mine ? '@me:x' : '@b:x', own: last.mine, sender_label: null, kind: 'text', body: latest.text, timestamp: events.indexOf(latest), sending: false, event_id: latest.id,
    }} as unknown as RoomListItemView
  }
  const shown = () => {
    if (hasNews) screen = lastSaid.addTo(view, summary(view)).preview.replace('You: ', '')
    hasNews = false
    return screen
  }
  let [hasFailed, isAfterStep] = [false, false]
  /** The device already has something else than the list goes by, so it can't tell what that was. The engine lists the room anew soon. */
  const isOutdated = () => listed.isDeleted || events.indexOf(listed) < from
  const look = async () => {
    shown()
    await settle() // until it has asked what it wants to know
    const isStep = shown().startsWith('step')
    if (listed.kind !== 'step' || isOutdated()) isAfterStep = false
    else if (!isAfterStep) isAfterStep = !isStep
    else if (!hasFailed) expect(isStep, 'a further step must not take the place of what was said, not even for a moment').toBe(false)
    if (listed.kind === 'said' && !isOutdated() && !reads) expect(shown(), 'what somebody says shows, whatever else isn’t answered').toBe(view.latest_event!.body)
  }

  hear()
  await look()
  for (const [i, {act, pick, ok}] of steps.entries()) {
    const add = (event: Omit<Event, 'id' | 'isDeleted'>) => events.push({...event, id: `$${i + 1}`, isDeleted: false})
    // What's edited or deleted further back than the device has goes unnoticed, as does what's deleted while it misses some.
    const here = events.slice(from)
    const said = here.filter(isSaid)
    if (act === 'say' || act === 'write') add({kind: 'said', mine: act === 'write', text: `said ${i}`})
    else if (act === 'step') add({kind: 'step', mine: false, text: `step ${i}`})
    else if (act === 'edit') {
      const about = said[pick % said.length]
      if (about) add({kind: 'edit', mine: about.mine, text: `edited ${i}`, about})
    }
    else if (act === 'delete') {
      const gone = here.filter(isShown)[pick % here.length]
      if (gone && gone !== events[0]) gone.isDeleted = true // so that there's always something
    }
    else if (act === 'miss') {
      hear()
      await look()
      await answers.answerAll(settle)
      from = Math.max(from, events.length - 1 - pick % 3)
    }
    else if (act === 'hear') hear()
    else if (act === 'answer') {
      hasFailed ||= !ok && answers.isOpen()
      answers.answer(pick, ok)
    }
    else if (act === 'answerAll') await answers.answerAll(settle)
    await settle()
    await look()
  }
  hear()
  await look()
  emit({type: 'sync_status', state: 'live'})
  for (let i = 0; i < 300; i++) {
    await look()
    await settle()
    if (!answers.isOpen()) break
    answers.answer(order[i % order.length], true)
    await settle()
  }
  expect(answers.isOpen(), 'it goes on asking').toBe(false)
  expect(shown()).toBe(textOf(events.findLast(isSaid)!))
}))
