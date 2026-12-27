import {isNotWaiting} from '@/engine/engine'
import type {TimelineItemView} from '@/engine/generated/protocol'
import type {Drafts, Mention, Message, OutgoingText} from './api'
import {isForPerson, isKeptState, isOnItsWay, isToBeLetGo, nextState, type ChangeEvent, type ChangeState, type KeptState} from './changeStates'
import {eventIdOf, remembered, type ChatCore} from './core'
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
/** What was on its way when achat ended goes out first after a start. By then it would have. */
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
  state: KeptState
}
interface Change extends Omit<Kept, 'state'> {
  state: ChangeState
  /** The engine can go on showing the words for a moment after it has let go. So only what it says after that is the message's own. */
  isOutOfView: boolean
  apply: (item: TimelineItemView) => TimelineItemView
}

const PART = 'changes'
const isKept = (change: Change): change is Change & Kept => isKeptState(change.state)

const toChange = (kept: Omit<Change, 'isOutOfView' | 'apply'>): Change => ({
  ...kept, isOutOfView: kept.state === 'free', apply: withText(kept.text.body, kept.isMadeHere ? null : toOutgoing(kept.text).formatted),
})
/** Without the content, because that of a file has its key. */
const pack = ({message, text: {body, mentions}, isMadeHere, transactionId, state}: Kept) => ({message: {...message, content: {}}, body, mentions, isMadeHere, transactionId, state})
const isMention = (value: Partial<Record<keyof Mention, unknown>> | null): value is Mention => typeof value?.userId === 'string' && typeof value.text === 'string'
/** Another version of achat may have written it. */
const unpack = (value: Partial<Record<keyof ReturnType<typeof pack>, unknown>> | null): Change[] => {
  const {message, body, mentions, isMadeHere, transactionId, state} = value ?? {}
  const {id, eventId, roomId, senderId} = (message ?? {}) as Partial<Record<keyof Message, unknown>>
  if (![id, eventId, roomId, senderId, body].every(part => typeof part === 'string') || !isKeptState(state)) return []
  const text = {body: body as string, mentions: Array.isArray(mentions) ? mentions.filter(isMention) : []}
  return [toChange({message: message as Message, text, isMadeHere: isMadeHere === true, transactionId: typeof transactionId === 'string' ? transactionId : null, state})]
}

/** The changes to messages that were typed here, until the server has them, or refuses them and somebody decides. What becomes of
 *  one is up to `nextState`. The engine shows only the first of several that wait, so the newest words are laid over the message.
 *  `isHeldBack`: whether the engine sends nothing in a room until somebody has decided. */
export const createNewestEdits = (core: ChatCore, drafts: Drafts, isHeldBack: (roomId: string) => Promise<boolean>) => {
  const {engine, engine: {rpc: {messages}}, changed, onDispose} = core
  /** Those of one message in the order they're sent. */
  let all = [...drafts.saved(PART).values()].flatMap(list => (Array.isArray(list) ? list : []).flatMap(unpack))
  /** From before this start. */
  const old = new Set(all)
  /** Those of them that the engine hasn't sent since. */
  const unheard = new Set(all)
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
    const {state} = change
    if (!isKeptState(state)) return
    const next = nextState(state, event, !change.isMadeHere && !!change.text.body)
    if (next === state) return
    if (isOnItsWay(state) && (next === 'gone' || !isOnItsWay(next))) endOlder(change)
    if (next === 'gone') return remove(change)
    change.state = next
    save(change)
    if (next === 'through') setTimeout(remove, SHOWN_WITHIN_MS, change)
    else if (isToBeLetGo(next)) letGo(change)
  }
  /** Whatever became of this one, nobody needs those that were typed before it. */
  const endOlder = (change: Change) => {
    if (!change.isMadeHere) olderThan(change).forEach(other => happens(other, 'newer answered'))
  }
  // If this fails, or achat ends before, it's done at the next start.
  const letGo = (change: Change) => void messages.cancelSend({room_id: change.message.roomId, transaction_id: change.transactionId!}).then(
    // It's false if it was sent just before.
    had => happens(change, had ? 'let go' : 'not there'),
    (error: unknown) => {
      if (isNotWaiting(error)) happens(change, 'not there')
      else console.warn('The engine may go on showing a refused change', error)
    })
  const of = (messageId: string | null) => all.filter(({message}) => message.eventId === messageId)
  const olderThan = (change: Change) => all.slice(0, all.indexOf(change)).filter(({message}) => message.eventId === change.message.eventId)
  const newest = (messageId: string | null) => of(messageId).findLast(({state}) => state !== 'late')
  const isWaiting = ({state}: Change) => state === 'typed' || state === 'handed over' || isOnItsWay(state)

  for (const change of all) {
    happens(change, 'start')
    if (isKept(change) && isToBeLetGo(change.state)) letGo(change)
  }

  /** Not known here, such as one from an achat that didn't keep them yet. Remembered, so that sending it again isn't taken for a change typed since. */
  const unknown = new Set<string>()
  onDispose(engine.onEditNews(({messageId, transactionId, fate}) => {
    if (unknown.has(transactionId)) return
    const mine = of(messageId)
    const change = mine.find(change => change.transactionId === transactionId) ?? mine.find(({state, transactionId}) => state !== 'typed' && !transactionId)
    if (!change) return void unknown.add(transactionId)
    if (fate !== 'sending') return happens(change, fate)
    const older = olderThan(change)
    unheard.delete(change)
    Object.assign(change, {transactionId, state: isKept(change) ? change.state : 'waiting'})
    happens(change, 'goes out')
    for (const other of all) if (older.includes(other) || (old.has(other) && !old.has(change) && other.message.roomId === change.message.roomId)) happens(other, 'passed')
  }))

  let listening: ReturnType<typeof setTimeout> | undefined
  onDispose(engine.onRoomsAnswered(isAnswered => {
    if (!isAnswered) clearTimeout(listening)
    listening = isAnswered ? listening ?? setTimeout(() => {
      const rooms = core.rooms()
      if (!rooms.length) return // It isn't loaded, so nothing says that a room was left. The next start tries again.
      all.filter(change => unheard.has(change)).forEach(change => {
        const {roomId} = change.message
        const isIn = rooms.some(room => room.room_id === roomId && room.state === 'joined')
        if (!isIn) return happens(change, 'room left')
        void isHeldBack(roomId).catch(() => false).then(isHeld => { if (!isHeld && unheard.has(change)) happens(change, 'silent') })
      })
    }, SILENT_MS) : undefined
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
      const change = toChange({message, text, isMadeHere, transactionId: null, state: 'typed'})
      all = [...all, change]
      void changed(message.roomId)
      return {
        handedOver: () => { change.state = 'handed over' },
        /** The engine has it for sure, also after a restart. */
        taken: () => {
          if (change.state !== 'handed over' && change.state !== 'late') return
          change.state = 'waiting'
          save(change)
        },
        tooLong: () => {
          if (change.state !== 'handed over') return
          change.state = 'late'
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
    /** Whether one in this room hasn't gone out yet, for example because the engine holds it back. */
    waitIn: (roomId: string): boolean => all.some(({state, message}) => isOnItsWay(state) && message.roomId === roomId),
    refusedOf,
    refusedIn: (roomId: string): Change[] => all.filter(change => change.message.roomId === roomId && refusedOf(change.message) === change),
    decide: (change: Change) => happens(change, 'decided'),
  }
}
export type NewestEdits = ReturnType<typeof createNewestEdits>
