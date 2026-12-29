import {FOR_NOW} from '@/engine/editWatch'
import type {TimelineItemView} from '@/engine/generated/protocol'
import type {ChatApi, Message} from './api'
import type {ChatCore} from './core'
import {alone, type OwnMessage} from './message'
import {isPending} from './outbox'
import {noteGivenUp, noteUpload, readUploadNotes} from './uploadNotes'

/** Phones lose their connection for moments all the time, so once or twice says nothing. */
const TRIES = 3
/** After any other answer the engine stops by itself, and the message says that it wasn't sent. */
const isForNow = (status: number | null) => status === null || FOR_NOW.has(status)

interface Upload {
  sent: number
  /** In a row, with a connection. */
  failures: number
  /** What the server answered last. Null if it didn't. */
  status: number | null
  isRunning: boolean
}
/** What's known of a file from handing it to the engine, so not after a restart. */
interface HandedOver {
  /** More than one if the same film goes to several rooms. */
  roomIds: Set<string>
  /** The picture that stands for a film or photo goes out before it, and by itself. */
  isCover: boolean
  at: number
  readyMs: number | null
  storedMs: number | null
}

/**
 * Files on their way to the server. Of an upload only the size is known (src/engine/uploads.ts), and of a film that waits to be
 * sent, not even that. But each room's messages go out in order, so an upload for a room is about the first that waits there. One
 * from before achat was started can be for any room, so the first file that waits in the open one is taken for it.
 * `itemsIn` and `read` are as for the outbox.
 */
export const createUploads = (core: ChatCore, {itemsIn, read}: {
  itemsIn: (roomId: string) => readonly TimelineItemView[]
  read: (roomId: string, item: TimelineItemView) => OwnMessage | null
}) => {
  /** Both by size. The upload that something was heard of last is at the end. */
  const [uploads, handedOver] = [new Map<number, Upload>(), new Map<number, HandedOver>()]
  core.onDispose(core.engine.onUpload(news => {
    const {size, sent} = news
    const {failures, status} = uploads.get(size) ?? {failures: 0, status: null}
    const file = handedOver.get(size)
    uploads.delete(size)
    if (news.state === 'going') {
      if (file) file.storedMs ??= performance.now() - file.at
      uploads.set(size, {sent, failures, status, isRunning: true})
    } else if (news.state === 'failed') {
      const isCounted = isForNow(news.status) && navigator.onLine
      uploads.set(size, {sent: 0, failures: isForNow(news.status) ? failures + Number(isCounted) : 0, status: isCounted ? news.status : status, isRunning: false})
    } else if (news.state === 'sent' && !file?.isCover) uploads.set(size, {sent: size, failures: 0, status: null, isRunning: false}) // its message is still to go
    void core.changed()
    if (news.state !== 'going') noteUpload(news, {readyMs: file?.readyMs ?? null, storedMs: file?.storedMs ?? null})
  }))
  const waitingIn = (roomId: string) => itemsIn(roomId).filter(isPending)
  /** The upload for the first message that waits in a room, if it has a file. */
  const uploadIn = (roomId: string): {message: OwnMessage; size: number; upload: Upload} | null => {
    const [first] = waitingIn(roomId)
    const message = first && read(roomId, first)
    if (!message?.attachment) return null
    const all = [...uploads]
    const [size, upload] = all.findLast(([size]) => handedOver.get(size)?.roomIds.has(roomId)) ?? all.findLast(([size]) => !handedOver.has(size)) ?? []
    return size === undefined || !upload ? null : {message, size, upload}
  }
  const uploadOf = ({roomId, transactionId}: Message) => {
    const found = uploadIn(roomId)
    return transactionId !== null && found?.message.transactionId === transactionId ? found : null
  }
  const api: ChatApi['uploads'] = {
    notes: readUploadNotes,
    share: message => {
      const found = uploadOf(message)
      return !found || handedOver.get(found.size)?.isCover ? 0 : found.upload.sent / found.size
    },
    stuck: roomId => {
      const found = uploadIn(roomId)
      return found && found.upload.failures >= TRIES ? {message: alone(found.message), status: found.upload.status, holdsUp: waitingIn(roomId).length > 1} : null
    },
  }
  return {
    api,
    /** Call it right before the engine gets a file. */
    handOver: (roomId: string, size: number, cover: number | null, readyMs: number) => {
      const add = (size: number, isCover: boolean, readyMs: number | null) => {
        if (!uploads.get(size)?.isRunning) uploads.delete(size) // it's from an earlier message
        handedOver.set(size, {roomIds: new Set(handedOver.get(size)?.roomIds).add(roomId), isCover, at: performance.now(), readyMs, storedMs: null})
      }
      if (cover !== null) add(cover, true, null)
      add(size, false, readyMs)
    },
    /** Call it before a message is given up, and what it gives after that. If it's sent again, it begins anew. */
    givingUp: (message: Message) => {
      const found = uploadOf(message)
      return () => {
        if (!found || uploads.get(found.size)?.isRunning) return // a try that's on its way says so itself
        if (uploads.delete(found.size)) noteGivenUp(found.size)
      }
    },
  }
}
