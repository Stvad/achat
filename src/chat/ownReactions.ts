import type {TimelineItemView} from '@/engine/generated/protocol'
import type {Message} from './api'
import {eventIdOf, remembered, type ChatCore} from './core'
import type {LateReactions} from './lateReactions'

/** How long after a click another on the same reaction counts as fast. */
const FAST_MS = 10_000
/** How long to wait before telling the engine, by how often it was told since the last click. */
const PATIENCE_MS = [0, 300, 600, 1200, 2400, 4800]

/** A reaction that was just clicked. */
interface Clicked {
  message: Message
  key: string
  /** Whether it's to be there, by the last click. */
  on: boolean
  at: number
  /** How often the engine was told since the last click. */
  told: number
  /** It was right once. After a single click, whatever changes it then is somebody's wish, maybe on another device. */
  wasRight: boolean
  /** Shows the message as it's to be, once it was clicked again. Null after a single click: then it stays right. After more it
   *  can change once more, when the server has heard of all of them. */
  lay: ((item: TimelineItemView) => TimelineItemView) | null
  /** Whether it's there, as far as the engine has said. */
  isThere: boolean
  /** Why it failed since the last click. It isn't told again then. */
  failure: {error: unknown} | null
  /** For those who clicked again, until it's so. */
  done: PromiseWithResolvers<void> | null
  wake: () => void
}

const has = ({reactions}: TimelineItemView, key: string, person: string) => reactions.some(each => each.key === key && each.senders.includes(person))
const withReaction = (key: string, me: string, on: boolean) => remembered((item: TimelineItemView): TimelineItemView => {
  const {reactions, content} = item
  if (content.kind === 'redacted' || has(item, key, me) === on) return item
  if (!reactions.some(each => each.key === key)) return {...item, reactions: [...reactions, {key, senders: [me]}]}
  const now = (senders: string[]) => (on ? [...senders, me] : senders.filter(id => id !== me))
  return {...item, reactions: reactions.map(each => (each.key === key ? {...each, senders: now(each.senders)} : each)).filter(({senders}) => senders.length)}
})

/**
 * Gives and takes back this person's reactions. The engine can only switch one, and while the last switch is on its way to
 * the server that can do nothing, or the opposite. So after fast clicks this shows what was clicked last, and tells the
 * engine again until it's so.
 */
export const createOwnReactions = ({engine, userId, changed, onDispose}: ChatCore, {inUsual, takeBack}: Pick<LateReactions, 'takeBack'> & {
  /** The message in the room's usual list, which goes up to the newest. Only for these does the engine change its list before it
   *  answers. Of others, such as in a thread or an older place that goes further back, it asks the server and does it there. Then
   *  its answer is what counts, and the list hears of it later. */
  inUsual: (message: Message) => TimelineItemView | null
}) => {
  const clicked = new Map<string, Clicked>()
  let isOver = false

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

  const isRight = (one: Clicked): boolean => {
    const loaded = inUsual(one.message)
    if (loaded) one.isThere = loaded.content.kind === 'redacted' ? one.on : has(loaded, one.key, userId)
    return one.isThere === one.on
  }
  const react = async ({message, key}: Clicked) => {
    if (!await takeBack(message, key)) await engine.rpc.messages.react({room_id: message.roomId, event_id: eventIdOf(message), key})
  }
  const tell = async (one: Clicked) => {
    const [isLoaded, before] = [inUsual(one.message) !== null, one.isThere]
    let [isAnswered, isLate] = [false, false]
    void react(one).then(() => { if (!isLoaded) one.isThere = !before }, error => {
      if (isLate) console.warn('The reaction wasn’t sent', error)
      if (one.told > 0) one.failure = {error}
    }).finally(() => {
      isAnswered = true
      one.wake()
    })
    // In the usual list, the answer can come much later than the list has it, because the engine also notes on the server which emoji are used.
    for (isRight(one); !isAnswered && !isOver && one.isThere === before; isRight(one)) await news(one, FAST_MS)
    isLate = true
  }
  /** Until it's right by itself or was clicked again, but not longer than this. */
  const patiently = async (one: Clicked, ms: number) => {
    for (const end = Date.now() + ms; !isOver && one.told > 0 && !one.failure && !isRight(one) && Date.now() < end;) await news(one, end - Date.now())
  }

  const lookAfter = async (one: Clicked) => {
    while (!isOver) {
      if (isRight(one) || (one.wasRight && !one.lay)) {
        one.wasRight = true
        one.told ||= 1
        one.done?.resolve()
        one.done = null
        const left = one.at + FAST_MS - Date.now()
        if (left <= 0) return
        await news(one, left)
        continue
      }
      if (one.told === PATIENCE_MS.length) throw new Error('The reaction didn’t get there')
      await patiently(one, PATIENCE_MS[one.told])
      if (isOver || isRight(one)) continue
      if (one.failure) throw one.failure.error
      one.told++
      await tell(one)
    }
  }

  const toggle = async (message: Message, key: string): Promise<void> => {
    const place = `${message.roomId} ${eventIdOf(message)} ${key}`
    const known = clicked.get(place)
    if (known) {
      Object.assign(known, {on: !known.on, at: Date.now(), told: 0, failure: null, lay: withReaction(key, userId, !known.on)})
      known.wake()
      void changed(message.roomId)
      return (known.done ??= Promise.withResolvers<void>()).promise
    }
    const loaded = inUsual(message)
    const isThere = loaded ? has(loaded, key, userId) : message.reactions.some(each => each.key === key && each.mine)
    const one: Clicked = {message, key, on: !isThere, at: Date.now(), told: 1, wasRight: false, lay: null, isThere, failure: null, done: null, wake: () => {}}
    clicked.set(place, one)
    const first = tell(one)
    void first.then(() => lookAfter(one)).then(() => one.done?.resolve(), error => one.done?.reject(error)).finally(() => {
      clicked.delete(place)
      if (one.lay) void changed(message.roomId)
    })
    await first
    if (one.failure) throw one.failure.error
  }

  return {
    toggle,
    /** The message as it is after the last click. */
    shown: (item: TimelineItemView): TimelineItemView => {
      for (const {message, lay} of clicked.values()) if (lay && message.eventId === item.event_id) item = lay(item)
      return item
    },
  }
}
