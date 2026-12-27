import type {TimelineItemView} from '@/engine/generated/protocol'
import type {Message} from './api'
import {eventIdOf, isClosed, remembered, type ChatCore} from './core'
import type {LateReactions} from './lateReactions'

/** How long after a click another on the same reaction can meet what's still on its way. */
const REMEMBERED_MS = 60_000
/** How long it's looked after once it's right. The server's word on earlier clicks can still change it. */
const WATCHED_MS = 10_000
/** Until then, somebody may click again before the list shows the first click. */
const UNSEEN_MS = 1000
/** How long to wait before telling the engine, by how often it was told since the last click. */
const PATIENCE_MS = [0, 300, 600, 1200, 2400, 4800]
/** The engine sets no limit. */
const ANSWER_MS = 30_000

/** A reaction that was clicked lately. */
interface Clicked {
  message: Message
  key: string
  /** Whether it's to be there, by the last click. */
  on: boolean
  /** Of the last click, or of what it last led to. */
  at: number
  /** It has been shown as it was clicked, so whatever is shown later is what somebody clicks on. */
  wasShown: boolean
  /** Shows the message as it's to be, while it's looked after. Null after a single click: the engine is told of that once, like
   *  of anything else, and what comes of it stays. */
  lay: ((item: TimelineItemView) => TimelineItemView) | null
  /** How often the engine was told since the last click. */
  told: number
  /** How many calls haven't been answered. */
  open: number
  /** Why the last one failed. It isn't told again then. */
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
 * the server that can do nothing, or the opposite. So after a second click this shows what was clicked last, and tells the
 * engine again until it's so.
 */
export const createOwnReactions = ({engine, userId, rooms, changed, onDispose}: ChatCore, {inUsual, takeBack}: Pick<LateReactions, 'takeBack'> & {
  /** The message in the room's usual list, which goes up to the newest. Only for these does the engine send a reaction in its
   *  turn, and show it before. Of others, such as in a thread or an older place that goes further back, it asks the server and
   *  does it there, and their lists hear of it later. */
  inUsual: (message: Message) => TimelineItemView | null
}) => {
  const {messages} = engine.rpc
  const clicked = new Map<string, Clicked>()
  let isOver = false

  /** As the usual list has it. Undefined if that doesn't have the message. A deleted one is as anybody wants it. */
  const inList = ({message, key, on}: Pick<Clicked, 'message' | 'key' | 'on'>): boolean | undefined => {
    const item = inUsual(message)
    return item ? (item.content.kind === 'redacted' ? on : has(item, key, userId)) : undefined
  }
  onDispose(engine.onEvent(({type}) => type === 'timeline_diff' && clicked.forEach(({wake}) => wake())))
  onDispose(() => {
    isOver = true
    clicked.forEach(({wake}) => wake())
  })
  /** Waits until this is true, but not longer than this. Says whether it is. */
  const until = async (one: Clicked, isSo: () => boolean, ms: number): Promise<boolean> => {
    for (const end = Date.now() + ms; !isOver && !isSo() && Date.now() < end;) await new Promise<void>(resolve => {
      const timer = setTimeout(resolve, end - Date.now())
      one.wake = () => {
        clearTimeout(timer)
        resolve()
      }
    })
    return isOver || isSo()
  }
  const answered = async (one: Clicked, isSo: () => boolean) => {
    if (!await until(one, isSo, ANSWER_MS)) throw new Error('The server didn’t answer')
  }
  /** What's to be known by its end has to be part of `work`. */
  const call = (one: Clicked, work: Promise<void>): Promise<void> => {
    one.open++
    return work.finally(() => {
      one.open--
      one.wake()
    })
  }

  const tell = async (one: Clicked) => {
    const {message, key} = one
    one.told++ // first, or a failure would be taken for an earlier click's, and it would go on for ever
    if (isClosed({rooms}, message.roomId)) throw new Error('This chat is closed, so nothing was sent.')
    if (!await takeBack(message, key)) await messages.react({room_id: message.roomId, event_id: eventIdOf(message), key})
  }
  const isThere = async (one: Clicked): Promise<boolean> => {
    const listed = inList(one)
    if (listed !== undefined) return listed
    const isDone = () => one.open === 0
    await answered(one, isDone)
    let ids: readonly string[] = []
    const {message, key} = one
    void call(one, messages.reactionEventIds({room_id: message.roomId, event_id: eventIdOf(message), key, sender: userId}).then(found => { ids = found }, error => { one.failure = {error} }))
    await answered(one, isDone)
    if (one.failure) throw one.failure.error
    return ids.length > 0
  }

  const lookAfter = async (one: Clicked) => {
    const isClicked = () => one.told === 0
    while (!isOver) {
      const now = await isThere(one)
      if (now === one.on) {
        one.done?.resolve()
        one.done = null
        one.told ||= 1
        if (await until(one, () => isClicked() || inList(one) === !one.on, one.at + WATCHED_MS - Date.now())) continue
        return
      }
      const patience = PATIENCE_MS[one.told]
      if (patience === undefined) throw new Error('The reaction didn’t get there')
      // It may be about to change by itself.
      if (patience && await until(one, () => isClicked() || !!one.failure || inList(one) === one.on, patience) && !one.failure) continue
      if (one.failure) throw one.failure.error
      const before = inList(one)
      let isAnswered = false
      void call(one, tell(one).catch(error => { if (!isClicked()) one.failure = {error} }).then(() => { isAnswered = true }))
      // The answer can come much later than the list has it, because the engine also notes on the server which emoji are used.
      await answered(one, () => isAnswered || (before !== undefined && inList(one) !== before))
      one.at = Date.now()
    }
  }

  const toggle = async (message: Message, key: string): Promise<void> => {
    for (const [place, {at, lay}] of clicked) if (!lay && Date.now() - at > REMEMBERED_MS) clicked.delete(place)
    const place = `${message.roomId} ${eventIdOf(message)} ${key}`
    const last = clicked.get(place)
    const isShown = inList({message, key, on: false}) ?? message.reactions.some(each => each.key === key && each.mine)
    if (!last) {
      const one: Clicked = {message, key, on: !isShown, at: Date.now(), wasShown: false, lay: null, told: 0, open: 0, failure: null, done: null, wake: () => {}}
      clicked.set(place, one)
      try {
        await call(one, tell(one))
      } catch (error) {
        if (!one.lay) clicked.delete(place)
        throw error
      }
      return
    }
    const isUnseen = !last.wasShown && Date.now() - last.at < UNSEEN_MS
    const on = !(last.lay || isUnseen ? last.on : isShown)
    const isLookedAfter = last.lay !== null
    Object.assign(last, {message, on, at: Date.now(), wasShown: false, lay: withReaction(key, userId, on), told: 0, failure: null})
    const {promise} = last.done ??= Promise.withResolvers<void>()
    void changed(message.roomId)
    if (isLookedAfter) last.wake()
    else void lookAfter(last).then(() => {
      last.done?.resolve() // the chat is over
      Object.assign(last, {lay: null, wasShown: true})
    }, error => {
      if (last.done) last.done.reject(error)
      else console.warn('The reaction wasn’t sent', error)
      last.lay = null
      clicked.delete(place)
    }).then(() => changed(message.roomId))
    return promise
  }

  return {
    toggle,
    /** The message as it is after the last click. */
    shown: (item: TimelineItemView): TimelineItemView => {
      for (const one of clicked.values()) if (one.message.eventId === item.event_id) {
        if (one.lay) item = one.lay(item)
        else one.wasShown ||= has(item, one.key, userId) === one.on
      }
      return item
    },
  }
}
