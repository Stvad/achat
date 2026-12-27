import type {TimelineItemView} from '@/engine/generated/protocol'
import type {Drafts, Mention, Message, OutgoingText} from './api'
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
/** For one that was sent, and whose answer came just when achat ended. */
const FORGOTTEN_MS = 7 * 24 * 60 * 60 * 1000

interface Edit {
  /** As it is without the change. */
  message: Message
  text: OutgoingText
  /** Nobody typed it, such as a transcript. It can be made again. */
  isMadeHere: boolean
  state: 'waiting' | 'through' | 'refused'
  /** The engine's name for it, from when it's first sent, and until the engine has let go of a refused one. The same after a restart. */
  transactionId: string | null
  at: number
  /** Whether the engine may send it, and whether it has it for sure, also after a restart. Then it's kept on the device. */
  isHandedOver: boolean
  isTaken: boolean
  /** Shows it in place of what the engine says. Not for one from before a restart. */
  apply: ((item: TimelineItemView) => TimelineItemView) | null
}

const PART = 'changes'
/** Without the content, because that of a file has its key. */
const pack = ({message, text: {body, mentions}, isMadeHere, state, transactionId, at}: Edit) => ({message: {...message, content: {}}, body, mentions, isMadeHere, state, transactionId, at})
const isMention = (value: Partial<Record<keyof Mention, unknown>> | null): value is Mention => typeof value?.userId === 'string' && typeof value.text === 'string'
/** Another version of achat may have written it. */
const unpack = (value: Partial<Record<keyof ReturnType<typeof pack>, unknown>> | null): Edit[] => {
  const {message, body, mentions, isMadeHere, state, transactionId, at} = value ?? {}
  const {id, eventId, roomId, senderId} = (message ?? {}) as Partial<Record<keyof Message, unknown>>
  if (![id, eventId, roomId, senderId, body].every(part => typeof part === 'string') || typeof at !== 'number') return []
  const edit: Edit = {
    message: message as Message, text: {body: body as string, mentions: Array.isArray(mentions) ? mentions.filter(isMention) : []}, isMadeHere: isMadeHere === true,
    state: state === 'refused' ? state : 'waiting', transactionId: typeof transactionId === 'string' ? transactionId : null, at, isHandedOver: true, isTaken: true, apply: null,
  }
  return edit.state === 'waiting' && edit.transactionId && Date.now() - at > FORGOTTEN_MS ? [] : [edit]
}

/** What was typed here, until the server has it, or refuses it and someone decides. The engine says neither, and doesn't give back
 *  the words. Of several edits that wait it shows only the first, and then each as it's sent. */
export const createNewestEdits = ({engine: {onEditNews, rpc: {messages}}, item: itemOf, changed, onDispose}: ChatCore, drafts: Drafts) => {
  /** By message, in the order they're sent. So what's heard of one says that those before it are over. */
  const all = new Map([...drafts.saved(PART)].map(([id, list]) => [id, (Array.isArray(list) ? list : []).flatMap(unpack)] as const))
  const set = (message: Message, change: (list: Edit[]) => Edit[]) => {
    const id = eventIdOf(message)
    const list = change(all.get(id) ?? [])
    all.set(id, list)
    const kept = list.filter(({isTaken, state}) => isTaken && state !== 'through')
    drafts.save(PART, id, kept.length ? kept.map(pack) : null)
    void changed(message.roomId)
  }
  const drop = (edit: Edit) => set(edit.message, list => list.filter(other => other !== edit))
  const newest = (messageId: string) => all.get(messageId)?.findLast(({apply}) => apply)
  /** Not while something newer is on its way. */
  const refusedOf = ({eventId}: Message) => {
    const last = all.get(eventId ?? '')?.at(-1)
    return last?.state === 'refused' && !last.isMadeHere && last.text.body ? last : null
  }

  /** The engine would show a refused one for good, in place of what everybody else sees, and may send nothing more in its room. */
  const letGo = (edit: Edit) => void messages.cancelSend({room_id: edit.message.roomId, transaction_id: edit.transactionId!}).then(() => { edit.transactionId = null })
    .catch(error => console.warn('The engine may go on showing a refused edit', error)).then(() => {
      edit.apply = null
      if (edit.isMadeHere || !edit.text.body) drop(edit) // a file whose text was to go has it again
      else set(edit.message, list => list)
    })
  // Achat may have ended before it was told to, or before anybody heard of the refusal. Trying again brings that back.
  for (const edit of [...all.values()].flat()) if (edit.transactionId) {
    if (edit.state === 'refused') letGo(edit)
    else messages.retrySend({room_id: edit.message.roomId, transaction_id: edit.transactionId}).catch(() => {}) // it's just on its way, or was sent
  }

  /** Sent, but not known here, such as one from an achat that didn't keep them yet. */
  const unknown = new Set<string>()
  onDispose(onEditNews(({messageId, transactionId, fate}) => {
    if (unknown.has(transactionId)) return
    const list = all.get(messageId) ?? []
    const edit = list.find(edit => edit.transactionId === transactionId) ?? (fate === 'sending' ? list.find(edit => edit.isHandedOver && edit.state === 'waiting' && !edit.transactionId) : null)
    if (!edit) return void unknown.add(transactionId)
    if (fate === 'sending') Object.assign(edit, {transactionId, isTaken: true})
    else edit.state = fate === 'accepted' ? 'through' : 'refused'
    set(edit.message, list => (fate === 'sending' ? list : list.slice(list.indexOf(edit))))
    if (fate === 'accepted') setTimeout(drop, SHOWN_WITHIN_MS, edit)
    if (fate === 'refused') letGo(edit)
  }))
  return {
    /** `isMadeHere` for words that nobody typed. They have no formatting. */
    begin: (message: Message, text: OutgoingText, isMadeHere = false) => {
      const edit: Edit = {
        message, text, isMadeHere, state: 'waiting', transactionId: null, at: Date.now(), isHandedOver: false, isTaken: false,
        apply: withText(text.body, isMadeHere ? null : toOutgoing(text).formatted),
      }
      const now = (change: Partial<Edit>) => {
        Object.assign(edit, change)
        set(message, list => list)
      }
      set(message, list => [...list, edit])
      return {
        handedOver: () => now({isHandedOver: true}),
        taken: () => now({isTaken: true}),
        /** To say that it will be sent. It still can be. */
        tooLong: () => now({apply: null}),
        failed: () => drop(edit),
      }
    },
    shown: (item: TimelineItemView): TimelineItemView => {
      const last = all.get(item.event_id ?? '')?.at(-1)
      if (item.content.kind === 'redacted' && last?.state === 'refused' && !last.transactionId) drop(last) // with its message
      return newest(item.event_id ?? '')?.apply!(item) ?? item
    },
    /** Whether others still see something else. */
    isWaiting: (messageId: string): boolean => newest(messageId)?.state === 'waiting',
    refusedOf, drop,
    /** Whether the message still says what it did when this was typed. If not, this would undo what somebody changed since. */
    isUpToDate: ({message}: Edit): boolean => {
      const now = itemOf(message)
      return !!now && textOf(now) === ((message.attachment ? message.caption : message.body) || null)
    },
    refusedIn: (roomId: string) => [...all.values()].flatMap(([one]) => (one?.message.roomId === roomId ? refusedOf(one.message) ?? [] : [])),
  }
}
export type NewestEdits = ReturnType<typeof createNewestEdits>
