import type {ChatApi, Message, OutgoingText} from './api'
import {eventIdOf, isClosed, type ChatCore} from './core'
import {losesFormatting} from './formatting'
import {textOf, type NewestEdits} from './newestEdits'
import {inTime} from './people'
import {fieldsOf} from './raw'
import {toOutgoing} from '../../shared/markdown'

const LOOK_UP_MS = 4000
/** After that, the next edit no longer waits for one that never ends. */
const SENT_WITHIN_MS = 30_000

export const createChanges = (core: ChatCore, {begin, mayWrite, mayDeleteOthers}: Pick<NewestEdits, 'begin'> & Pick<ChatApi['identities'], 'mayWrite'> & {mayDeleteOthers(roomId: string): boolean}): ChatApi['changes'] => {
  const {engine, item} = core
  const {messages, timeline} = engine.rpc
  const toldEveryone = async (message: Message): Promise<boolean> => {
    const {source} = await timeline.eventSource({room_id: message.roomId, event_id: eventIdOf(message), include_original: false})
    const {content} = JSON.parse(source) as {content?: {'m.mentions'?: {room?: unknown} | null} | null}
    return content?.['m.mentions']?.room === true
  }
  /** What each message was last changed to here, once that's sent. An edit can have to look something up first,
   *  so without waiting for it a later one could be sent before it, and the older text would stay. */
  const last = new Map<string, Promise<string | null>>()
  /** `send` gets what the message says since the last edit from here, which the engine may not know yet, and says what it says then. */
  const inTurn = (message: Message, send: (now: string | null) => Promise<string | null>): Promise<string | null> => {
    const id = eventIdOf(message)
    const before = last.get(id) ?? Promise.resolve(null)
    const sent = before.then(send)
    // Its time begins with its turn, or one that waited long would be overtaken by the next.
    last.set(id, before.then(() => inTime(sent, before, SENT_WITHIN_MS)))
    return sent
  }
  const said = (message: Message): string | null => {
    const now = item(message)
    return (now && textOf(now)) ?? null
  }
  /** The engine tells whoever the original didn't mention. So what an edit before this one said would be told again. */
  const toEdit = async (message: Message, text: OutgoingText, before: readonly (string | null)[]) => {
    const outgoing = toOutgoing(text)
    if (!outgoing.mentions_room) return outgoing
    const isNew = !before.some(body => body && toOutgoing({body}).mentions_room)
    return {...outgoing, mentions_room: isNew || await inTime(toldEveryone(message), false, LOOK_UP_MS)}
  }
  type EditParams = Parameters<typeof messages.edit>[0]
  const handOver = async (edit: ReturnType<NewestEdits['begin']>, params: EditParams | Promise<EditParams>) => {
    const tooLong = setTimeout(edit.tooLong, SENT_WITHIN_MS)
    try {
      const ready = await params
      edit.handedOver()
      await messages.edit(ready)
      edit.taken()
    } catch (error) {
      edit.failed()
      throw error
    } finally {
      clearTimeout(tooLong)
    }
  }
  const change = (message: Message, text: OutgoingText, more: {media_caption?: true} = {}) => {
    const edit = begin(message, text)
    return inTurn(message, async now => {
      await handOver(edit, toEdit(message, text, [now, said(message)]).then(outgoing => ({room_id: message.roomId, event_id: eventIdOf(message), ...outgoing, ...more})))
      return text.body
    })
  }
  /** What was deleted here, by the server's ids. The engine takes back reactions and older edits in the same way, which says nothing.
   *  What it doesn't have at hand it deletes at once, without keeping it to send, and then it says itself that it failed. */
  const deletions = new Map<string, {message: Message; isKept: Promise<boolean>}>()
  /** Somebody else may have, or the server did and its answer got lost. */
  const isDeleted = async (message: Message): Promise<boolean> => {
    const {source} = await timeline.eventSource({room_id: message.roomId, event_id: eventIdOf(message), include_original: false})
    return !!fieldsOf(fieldsOf(JSON.parse(source)).unsigned).redacted_because
  }
  return {
    canEdit: message => !isClosed(core, message.roomId) && message.mine && message.kind === 'm.text' && message.status === 'sent',
    losesFormatting,
    edit: async (message, text) => {
      await change(message, text)
    },
    canCaption: message => !isClosed(core, message.roomId) && message.mine && !!message.attachment && message.kind !== 'm.sticker' && message.status === 'sent',
    setCaption: async (message, text) => {
      await change(message, text ?? {body: ''}, {media_caption: true})
    },
    addCaption: async (message, {body, mentions}) => {
      let isAdded = false
      await inTurn(message, async typed => {
        const now = item(message)?.content
        if (typed || !now || !('caption' in now) || now.caption !== null) return typed
        await handOver(begin(message, {body, mentions}, true), {room_id: message.roomId, event_id: eventIdOf(message), body, media_caption: true, ...(mentions && {mentions: mentions.map(({userId}) => userId)})})
        isAdded = true
        return body
      })
      return isAdded
    },
    canDelete: message => (message.mine || mayDeleteOthers(message.roomId)) && message.status === 'sent' && message.kind !== 'deleted',
    delete: async message => {
      const which = {room_id: message.roomId, event_id: eventIdOf(message)}
      // In the queue it would wait behind what's held back until somebody has decided, and look as if it was done.
      const done = mayWrite(message.roomId) ? messages.redact(which) : messages.sendRedaction(which)
      deletions.set(which.event_id, {message, isKept: done.then(() => true, () => false)})
      await done
    },
    onDeleteRefused: listener => engine.onDeletionRefused(eventId => void (async () => {
      const {message, isKept} = deletions.get(eventId) ?? {}
      if (message && await isKept && !await isDeleted(message).catch(() => false)) listener(message)
    })()),
  }
}
