import {EngineError} from '@/engine/engine'
import type {TimelineItemView} from '@/engine/generated/protocol'
import {REACTS_TO} from '../../shared/reactions'
import type {Message} from './api'
import {eventIdOf, isClosed, remembered, type ChatCore} from './core'
import type {LateReactions} from './lateReactions'

/** How long after a click another on the same reaction can meet what's still on its way. */
const REMEMBERED_MS = 60_000
/** How long it's looked after once it's right, if clicks came faster than that, or if the engine was told more than once of the last one. What's still
 *  on its way can change it again. What another device does meanwhile can't be told from that, and is undone. */
const WATCHED_MS = 10_000
/** What the server says is there can be out of date by a moment. */
const LAG_MS = 1000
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
  /** The last click came while the one before could still be on its way. */
  isFast: boolean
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

/** The server has the same reaction already. */
const isDuplicate = (error: unknown) => error instanceof EngineError && error.errcode === 'M_DUPLICATE_ANNOTATION'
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
    one.told++
    if (isClosed({rooms}, message.roomId)) throw new Error('This chat is closed, so nothing was sent.')
    if (!await takeBack(message, key)) await messages.react({room_id: message.roomId, event_id: eventIdOf(message), key, extra: message.mine ? {} : {[REACTS_TO]: message.senderId}})
  }
  /** Undefined if it has to be asked again: the look-up failed, but there's a newer click. Also once the chat is over. */
  const isThere = async (one: Clicked): Promise<boolean | undefined> => {
    const listed = inList(one)
    if (listed !== undefined) return listed
    await answered(one, () => one.open === 0)
    if (isOver) return undefined
    const {message, key, lay} = one
    let found: boolean | undefined
    void call(one, messages.reactionEventIds({room_id: message.roomId, event_id: eventIdOf(message), key, sender: userId}).then(ids => { found = ids.length > 0 }, error => {
      if (one.lay === lay) one.failure = {error} // or it was clicked again, which deserves a look of its own
    }))
    await answered(one, () => one.open === 0)
    if (one.failure) throw one.failure.error
    return found
  }

  const lookAfter = async (one: Clicked) => {
    const isClicked = () => one.told === 0
    /** For which click the server was asked twice. */
    let sure: Clicked['lay'] = null
    while (!isOver) {
      const now = await isThere(one)
      if (now === undefined) continue
      if (now === one.on) {
        one.done?.resolve()
        one.done = null
        one.told ||= 1
        const isSure = inList(one) !== undefined || sure === one.lay
        sure = one.lay
        const left = one.isFast || one.told > 1 ? one.at + WATCHED_MS - Date.now() : 0
        if (await until(one, () => isClicked() || inList(one) === !one.on, isSure ? left : LAG_MS) || !isSure) continue
        return
      }
      const patience = PATIENCE_MS[one.told]
      if (patience === undefined) throw new Error('The reaction didn’t get there')
      // It may be about to change by itself.
      if (patience && await until(one, () => isClicked() || !!one.failure || inList(one) === one.on, patience) && !one.failure) continue
      if (one.failure) throw one.failure.error
      if (patience && inList(one) === undefined) {
        const again = await isThere(one)
        if (again === one.on) one.told++ // or it would go on for ever when every other look-up says something else
        if (again !== !one.on) continue
      }
      const {lay} = one
      const before = inList(one)
      let isAnswered = false
      void call(one, tell(one).catch(error => { if (one.lay === lay && !isDuplicate(error)) one.failure = {error} }).then(() => { isAnswered = true }))
      // The answer can come much later than the list has it, because the engine also notes on the server which emoji are used.
      await answered(one, () => isAnswered || (before !== undefined && inList(one) !== before))
      one.at = Date.now()
    }
  }

  const placeOf = (message: Message, key: string) => `${message.roomId} ${eventIdOf(message)} ${key}`
  const isMine = (message: Message, key: string): boolean => {
    const last = clicked.get(placeOf(message, key))
    const isUnseen = last && !last.wasShown && Date.now() - last.at < UNSEEN_MS
    return last && (last.lay || isUnseen) ? last.on : inList({message, key, on: false}) ?? message.reactions.some(each => each.key === key && each.mine)
  }

  const toggle = async (message: Message, key: string): Promise<void> => {
    for (const [place, {at, lay}] of clicked) if (!lay && Date.now() - at > REMEMBERED_MS) clicked.delete(place)
    const place = placeOf(message, key)
    const last = clicked.get(place)
    const on = !isMine(message, key)
    if (!last) {
      const one: Clicked = {message, key, on, at: Date.now(), wasShown: false, lay: null, isFast: false, told: 0, open: 0, failure: null, done: null, wake: () => {}}
      clicked.set(place, one)
      try {
        await call(one, tell(one))
      } catch (error) {
        if (isDuplicate(error)) return // given on another device, which this one hasn't heard of
        if (clicked.get(place) === one && !one.lay) clicked.delete(place)
        throw error
      }
      return
    }
    const isLookedAfter = last.lay !== null
    const isFast = Date.now() - last.at < WATCHED_MS
    Object.assign(last, {message, on, at: Date.now(), wasShown: false, lay: withReaction(key, userId, on), isFast, told: 0, failure: null})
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
    toggle, isMine,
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
