import type {TimelineItemView} from '@/engine/generated/protocol'
import type {Message} from './api'
import {eventIdOf, remembered, type ChatCore} from './core'

/** How long after a click another on the same reaction counts as fast. */
const FAST_MS = 10_000
/** How long the engine gets before it's told again, one after the other. */
const PATIENCE_MS = [300, 600, 1200, 2400, 4800]

/** A reaction that was just clicked. */
interface Clicked {
  message: Message
  key: string
  /** Whether it's to be there, by the last click. */
  on: boolean
  at: number
  /** Clicked more than once. Then it can change again after it was right, when the server has heard of all of them. */
  isFast: boolean
  /** It was right once. After a single click, whatever changes it then is somebody's wish, maybe on another device. */
  wasRight: boolean
  /** The engine hasn't been told of the last click. */
  isNew: boolean
  /** How often it was told again since then. */
  times: number
  waiting: PromiseWithResolvers<void>[]
  wake: () => void
  lay: (item: TimelineItemView) => TimelineItemView
}

const has = ({reactions}: TimelineItemView, key: string, person: string) => reactions.some(each => each.key === key && each.senders.includes(person))
const withOwn = (key: string, me: string, on: boolean) => remembered((item: TimelineItemView): TimelineItemView => {
  if (has(item, key, me) === on) return item
  const {reactions} = item
  if (!on) return {...item, reactions: reactions.map(each => (each.key === key ? {...each, senders: each.senders.filter(id => id !== me)} : each)).filter(({senders}) => senders.length)}
  if (!reactions.some(each => each.key === key)) return {...item, reactions: [...reactions, {key, senders: [me]}]}
  return {...item, reactions: reactions.map(each => (each.key === key ? {...each, senders: [...each.senders, me]} : each))}
})

/**
 * Gives and takes back this person's reactions. The engine can only switch one, and while the last switch is on its way to
 * the server that can do nothing, or the opposite. So after fast clicks this shows what was clicked last, and tells the
 * engine again until it's so.
 */
export const createOwnReactions = ({engine, userId, item, changed, onDispose}: ChatCore) => {
  const clicked = new Map<string, Clicked>()
  let isOver = false
  /** Undefined if the message isn't loaded. */
  const isThere = (message: Message, key: string): boolean | undefined => {
    const loaded = item(message)
    return loaded ? has(loaded, key, userId) : undefined
  }
  const isRight = ({message, key, on}: Clicked) => (isThere(message, key) ?? on) === on
  const tell = ({message, key}: Pick<Clicked, 'message' | 'key'>) => engine.rpc.messages.react({room_id: message.roomId, event_id: eventIdOf(message), key})

  onDispose(engine.onEvent(({type}) => type === 'timeline_diff' && clicked.forEach(({wake}) => wake())))
  onDispose(() => {
    isOver = true
    clicked.forEach(({wake}) => wake())
  })
  /** Until something changes, but not longer than this. */
  const news = (one: Clicked, ms: number) => new Promise<void>(resolve => {
    const timer = setTimeout(resolve, ms)
    one.wake = () => {
      clearTimeout(timer)
      resolve()
    }
  })
  /** Until it's right by itself or was clicked again, but not longer than this. */
  const patiently = async (one: Clicked, ms: number) => {
    for (const end = Date.now() + ms; !isOver && !one.isNew && !isRight(one) && Date.now() < end;) await news(one, end - Date.now())
  }

  const lookAfter = async (one: Clicked) => {
    let error: unknown = new Error('The reaction didn’t get there')
    while (!isOver) {
      if (isRight(one) || (one.wasRight && !one.isFast)) {
        Object.assign(one, {isNew: false, wasRight: true})
        one.waiting.splice(0).forEach(({resolve}) => resolve())
        const left = one.at + FAST_MS - Date.now()
        if (left <= 0) return
        await news(one, left)
        continue
      }
      if (!one.isNew) {
        if (one.times === PATIENCE_MS.length) throw error
        await patiently(one, PATIENCE_MS[one.times])
        if (one.isNew || isRight(one)) continue
        one.times++
      }
      one.isNew = false
      await tell(one).catch(reason => { error = reason })
    }
  }

  const toggle = async (message: Message, key: string): Promise<void> => {
    const place = `${message.roomId} ${eventIdOf(message)} ${key}`
    const known = clicked.get(place)
    if (known) {
      const done = Promise.withResolvers<void>()
      Object.assign(known, {on: !known.on, at: Date.now(), isFast: true, isNew: true, times: 0, lay: withOwn(key, userId, !known.on)})
      known.waiting.push(done)
      known.wake()
      void changed(message.roomId)
      return done.promise
    }
    const there = isThere(message, key)
    if (there === undefined) return void await tell({message, key})
    const one: Clicked = {message, key, on: !there, at: Date.now(), isFast: false, isNew: false, wasRight: false, times: 0, waiting: [], wake: () => {}, lay: withOwn(key, userId, !there)}
    clicked.set(place, one)
    const first = tell(one)
    void first.catch(() => {}).then(() => lookAfter(one)).catch(error => one.waiting.forEach(({reject}) => reject(error))).finally(() => {
      clicked.delete(place)
      if (one.isFast) void changed(message.roomId)
    })
    await first
  }

  return {
    toggle,
    /** The message as it is after the last click. */
    shown: (item: TimelineItemView): TimelineItemView => {
      for (const {message, isFast, lay} of clicked.values()) if (isFast && message.eventId === item.event_id) item = lay(item)
      return item
    },
  }
}
