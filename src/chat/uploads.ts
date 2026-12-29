import type {TimelineItemView} from '@/engine/generated/protocol'
import type {ChatApi, Message} from './api'
import type {ChatCore} from './core'
import {alone, type OwnMessage} from './message'
import {isPending} from './outbox'
import {noteGivenUp, noteUpload, readUploadNotes} from './uploadNotes'

/** Phones lose their connection for moments all the time, so once or twice says nothing. */
const TRIES = 3

interface Going {
  sent: number
  /** In a row, with a connection. */
  failures: number
  /** What the server answered last. Null if it didn't. */
  status: number | null
}

/** Files on their way to the server, by their size, which is all that's known of them (src/engine/uploads.ts). Two of exactly
 *  the same size are taken for one. `itemsIn` and `read` are as for the outbox. */
export const createUploads = (core: ChatCore, {itemsIn, read}: {
  itemsIn: (roomId: string) => readonly TimelineItemView[]
  read: (roomId: string, item: TimelineItemView) => OwnMessage | null
}): {api: ChatApi['uploads']; forget: (message: Message) => void; ready: (size: number, ms: number) => void} => {
  const going = new Map<number, Going>()
  /** For the notes, by the size of the file. `at` is when the engine got it. */
  const preparing = new Map<number, {at: number; readyMs: number; storedMs: number | null}>()
  core.onDispose(core.engine.onUpload(news => {
    const {size} = news
    const {failures, status} = going.get(size) ?? {failures: 0, status: null}
    const prepared = preparing.get(size)
    if (news.state === 'going') {
      if (prepared) prepared.storedMs ??= performance.now() - prepared.at
      going.set(size, {sent: news.sent, failures, status})
    } else {
      noteUpload(news, {readyMs: prepared?.readyMs ?? null, storedMs: prepared?.storedMs ?? null})
      if (news.state === 'failed') going.set(size, {sent: 0, failures: failures + Number(navigator.onLine), status: news.status})
      else {
        going.delete(size)
        preparing.delete(size)
      }
    }
    void core.changed()
  }))
  const of = ({attachment}: Pick<Message, 'attachment'>) => going.get(attachment?.size ?? 0)
  return {
    api: {
      notes: readUploadNotes,
      share: message => Math.min(1, (of(message)?.sent ?? 0) / (message.attachment?.size ?? 1)),
      stuck: roomId => {
        // They go out in order, so only the first can be on its way.
        const [first, ...others] = itemsIn(roomId).filter(isPending)
        const message = first && read(roomId, first)
        const known = message && of(message)
        return known && known.failures >= TRIES ? {message: alone(message), failures: known.failures, status: known.status, holdsUp: others.length > 0} : null
      },
    },
    ready: (size, readyMs) => { preparing.set(size, {at: performance.now(), readyMs, storedMs: null}) },
    /** Someone gave it up. If they send it again, they begin anew. */
    forget: ({attachment}) => {
      const size = attachment?.size ?? 0
      if (going.get(size)?.sent === 0) noteGivenUp(size) // a try that's on its way says so itself
      going.delete(size)
      preparing.delete(size)
    },
  }
}
