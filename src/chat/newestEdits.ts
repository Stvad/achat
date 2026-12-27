import {EngineError} from '@/engine/engine'
import type {TimelineItemView} from '@/engine/generated/protocol'
import type {Drafts, Mention, Message, OutgoingText} from './api'
import {isForPerson, isOnItsWay, isToBeLetGo, nextState, type ChangeEvent, type ChangeState} from './changeStates'
import {eventIdOf, remembered, type ChatCore} from './core'
import {deletedBy} from './message'
import {toOutgoing} from '../../shared/markdown'

/** What someone can change about it. Undefined if there's nothing, as in a deleted message. */
export const textOf = ({content}: TimelineItemView): string | null | undefined =>
  'caption' in content ? content.caption || null : 'body' in content ? content.body || null : undefined

const withText = (body: string, html: string | null) => remembered((item: TimelineItemView): TimelineItemView => {
  if (textOf(item) === undefined) return item
  const now = 'caption' in item.content ? {caption: body || null} : {body, jumbo: null}
  return {...item, content: {...item.content, ...now, html, edited: true} as TimelineItemView['content']}
})

/** The engine shows an edit a moment after the server has it. */
const SHOWN_WITHIN_MS = 1000
/** On a fast Mac the engine sends the first one 20 ms after the server answers. */
const SILENT_MS = 30_000

/** What's kept on the device: the engine doesn't give back the words. */
interface Kept {
  /** As it is without the change. */
  message: Message
  text: OutgoingText
  /** Nobody typed it, such as a transcript. It has no formatting, and can be made again. */
  isMadeHere: boolean
  /** The engine's name for it, from when it's first sent. */
  transactionId: string | null
  state: ChangeState
}
interface Change extends Omit<Kept, 'state'> {
  /** `typed`: the engine doesn't have it for sure, so it isn't kept here. `through`: the server has it, and the engine is about to show it. */
  state: ChangeState | 'typed' | 'through'
  /** From before this start. */
  isOld: boolean
  /** The engine may send it. */
  isHandedOver: boolean
  hasGoneOut: boolean
  /** It takes too long to say that it will be sent. It still can be. */
  isHidden: boolean
  /** The engine can go on showing the words for a moment after it has let go. So only what it says after that is the message's own. */
  isOutOfView: boolean
  apply: (item: TimelineItemView) => TimelineItemView
}

const PART = 'changes'
const STATES: readonly unknown[] = ['waiting', 'sending', 'doubtful', 'refused', 'dropped', 'free'] satisfies ChangeState[]
const isKept = (change: Change): change is Change & Kept => STATES.includes(change.state)

const toChange = (kept: Omit<Change, 'isOld' | 'isHandedOver' | 'hasGoneOut' | 'isHidden' | 'isOutOfView' | 'apply'>, isOld: boolean): Change => ({
  ...kept, isOld, isHandedOver: isOld, hasGoneOut: false, isHidden: false, isOutOfView: isOld && kept.state === 'free', apply: withText(kept.text.body, kept.isMadeHere ? null : toOutgoing(kept.text).formatted),
})
/** Without the content, because that of a file has its key. */
const pack = ({message, text: {body, mentions}, isMadeHere, transactionId, state}: Kept) => ({message: {...message, content: {}}, body, mentions, isMadeHere, transactionId, state})
const isMention = (value: Partial<Record<keyof Mention, unknown>> | null): value is Mention => typeof value?.userId === 'string' && typeof value.text === 'string'
/** Another version of achat may have written it. */
const unpack = (value: Partial<Record<keyof ReturnType<typeof pack>, unknown>> | null): Change[] => {
  const {message, body, mentions, isMadeHere, transactionId, state} = value ?? {}
  const {id, eventId, roomId, senderId} = (message ?? {}) as Partial<Record<keyof Message, unknown>>
  if (![id, eventId, roomId, senderId, body].every(part => typeof part === 'string') || !STATES.includes(state)) return []
  const text = {body: body as string, mentions: Array.isArray(mentions) ? mentions.filter(isMention) : []}
  return [toChange({message: message as Message, text, isMadeHere: isMadeHere === true, transactionId: typeof transactionId === 'string' ? transactionId : null, state: state as ChangeState}, true)]
}

/** The changes to messages that were typed here, until the server has them, or refuses them and somebody decides. What becomes of
 *  one is up to `nextState`. The engine shows only the first of several that wait, so the newest words are laid over the message. */
export const createNewestEdits = (core: ChatCore, drafts: Drafts) => {
  const {engine, engine: {rpc: {messages}}, changed, onDispose} = core
  /** Those of one message in the order they're sent. */
  let all = [...drafts.saved(PART).values()].flatMap(list => (Array.isArray(list) ? list : []).flatMap(unpack))
  const save = ({message: {roomId}}: Change) => {
    const kept = all.filter(isKept).filter(({message}) => message.roomId === roomId)
    drafts.save(PART, roomId, kept.length ? kept.map(pack) : null)
    void changed(roomId)
  }
  const remove = (change: Change) => {
    all = all.filter(other => other !== change)
    save(change)
  }
  const happens = (change: Change, event: ChangeEvent) => {
    if (!isKept(change)) return
    const next = nextState(change.state, event, !change.isMadeHere && !!change.text.body)
    if (next === change.state) return
    if (isOnItsWay(change.state) && (next === 'gone' || !isOnItsWay(next))) endOlder(change)
    if (next === 'gone') return remove(change)
    change.state = next
    save(change)
    if (isToBeLetGo(next)) letGo(change)
  }
  /** Whatever became of this one, nobody needs those that were typed before it. */
  const endOlder = (change: Change) => {
    if (!change.isMadeHere) olderThan(change).forEach(other => happens(other, 'newer answered'))
  }
  // If this fails, or achat ends before, it's done at the next start.
  const letGo = (change: Change) => void messages.cancelSend({room_id: change.message.roomId, transaction_id: change.transactionId!}).then(
    () => happens(change, 'let go'),
    (error: unknown) => {
      if (error instanceof EngineError && error.code === 'unknown_local_echo') happens(change, 'not there')
      else console.warn('The engine may go on showing a refused change', error)
    })
  const of = (messageId: string | null) => all.filter(({message}) => message.eventId === messageId)
  const olderThan = (change: Change) => all.slice(0, all.indexOf(change)).filter(({message}) => message.eventId === change.message.eventId)
  const newest = (messageId: string | null) => of(messageId).findLast(({isHidden}) => !isHidden)
  const isWaiting = ({state}: Change) => state === 'typed' || (state !== 'through' && isOnItsWay(state))

  for (const change of all) {
    happens(change, 'start')
    if (isKept(change) && isToBeLetGo(change.state)) letGo(change)
  }

  /** Sent, but not known here, such as one from an achat that didn't keep them yet. */
  const unknown = new Set<string>()
  onDispose(engine.onEditNews(({messageId, transactionId, fate}) => {
    if (unknown.has(transactionId)) return
    const mine = of(messageId)
    const change = mine.find(change => change.transactionId === transactionId) ?? (fate === 'sending' ? mine.find(change => change.isHandedOver && !change.transactionId) : null)
    if (!change) return void unknown.add(transactionId)
    if (fate === 'sending') {
      const older = olderThan(change)
      Object.assign(change, {transactionId, hasGoneOut: true, isHidden: false, state: isKept(change) ? change.state : 'waiting'})
      happens(change, 'goes out')
      for (const other of all) if (older.includes(other) || (other.isOld && !change.isOld && other.message.roomId === change.message.roomId)) happens(other, 'passed')
      return
    }
    if (fate === 'refused' || !isWaiting(change)) return happens(change, fate)
    endOlder(change)
    Object.assign(change, {state: 'through'})
    save(change)
    setTimeout(remove, SHOWN_WITHIN_MS, change)
  }))

  let listening: ReturnType<typeof setTimeout> | undefined
  onDispose(engine.onRoomsAnswered(isAnswered => {
    if (!isAnswered) clearTimeout(listening)
    listening = isAnswered ? listening ?? setTimeout(() => all.filter(({isOld, hasGoneOut}) => isOld && !hasGoneOut).forEach(change => {
      const isIn = core.rooms().some(room => room.room_id === change.message.roomId && room.state === 'joined')
      happens(change, isIn ? 'silent' : 'room left')
    }), SILENT_MS) : undefined
  }))
  onDispose(engine.onEvent(event => {
    if (event.type !== 'timeline_aggregations' || !all.length) return
    event.items.map(deletedBy).forEach(id => typeof id === 'string' && of(id).forEach(change => happens(change, 'deleted')))
  }))
  onDispose(() => clearTimeout(listening))

  /** What somebody has to decide about. Not while something newer is on its way. */
  const refusedOf = ({eventId}: Message): Change | null => {
    const last = newest(eventId)
    return last && isKept(last) && isForPerson(last.state) ? last : null
  }
  return {
    begin: (message: Message, text: OutgoingText, isMadeHere = false) => {
      eventIdOf(message)
      const change = toChange({message, text, isMadeHere, transactionId: null, state: 'typed'}, false)
      all = [...all, change]
      void changed(message.roomId)
      return {
        handedOver: () => { change.isHandedOver = true },
        /** The engine has it for sure, also after a restart. */
        taken: () => {
          if (change.state !== 'typed') return
          Object.assign(change, {state: 'waiting', isHidden: false})
          save(change)
        },
        tooLong: () => {
          change.isHidden = true
          void changed(message.roomId)
        },
        failed: () => remove(change),
      }
    },
    shown: (item: TimelineItemView): TimelineItemView => {
      const last = all.length && item.event_id ? newest(item.event_id) : null
      if (!last) return item
      const now = textOf(item)
      if (now === undefined) of(item.event_id).forEach(change => happens(change, 'deleted'))
      else if (now !== (last.text.body || null)) last.isOutOfView ||= last.state === 'free'
      else if (last.isOutOfView) happens(last, 'said')
      return isWaiting(last) || last.state === 'through' ? last.apply(item) : item
    },
    /** Whether others still see something else. */
    isWaiting: (messageId: string): boolean => {
      const last = newest(messageId)
      return !!last && isWaiting(last)
    },
    refusedOf,
    refusedIn: (roomId: string): Change[] => all.filter(change => change.message.roomId === roomId && refusedOf(change.message) === change),
    decide: (change: Change) => happens(change, 'decided'),
  }
}
export type NewestEdits = ReturnType<typeof createNewestEdits>
