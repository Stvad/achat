import {FOR_NOW} from '@/engine/editWatch'
import type {TimelineItemView} from '@/engine/generated/protocol'
import type {ChatApi, Message} from './api'
import type {ChatCore} from './core'
import {alone, didFail, type OwnMessage} from './message'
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
  roomId: string
  filename: string
  size: number
  /** The size of the picture that stands for a film or photo. It goes out before it, and by itself. */
  cover: number | null
  at: number
  readyMs: number
  storedMs: number | null
}

/**
 * Files on their way to the server. Of an upload only the size is known (src/engine/uploads.ts), and of a film that waits to be
 * sent, not even that. So what was handed over is found again by its room, its name and its order. One from before achat was
 * started can be for any room, so the first file that waits in the open one is taken for it only if nothing waits in another.
 * The same film for two rooms counts as one.
 * `itemsIn` and `read` are as for the outbox.
 */
export const createUploads = (core: ChatCore, {itemsIn, read}: {
  itemsIn: (roomId: string) => readonly TimelineItemView[]
  read: (roomId: string, item: TimelineItemView) => OwnMessage | null
}) => {
  /** Both by size. The upload that something was heard of last is at the end. */
  const uploads = new Map<number, Upload>()
  const handedOver: HandedOver[] = []
  core.onDispose(core.engine.onUpload(news => {
    const {size, sent} = news
    const {failures, status} = uploads.get(size) ?? {failures: 0, status: null}
    const file = handedOver.findLast(file => file.size === size)
    const isCover = !file && handedOver.some(({cover}) => cover === size)
    uploads.delete(size)
    if (news.state === 'going') {
      if (file) file.storedMs ??= performance.now() - file.at
      uploads.set(size, {sent, failures, status, isRunning: true})
    } else if (news.state === 'failed') {
      const isCounted = isForNow(news.status) && navigator.onLine
      uploads.set(size, {sent: 0, failures: isForNow(news.status) ? failures + Number(isCounted) : 0, status: isCounted ? news.status : status, isRunning: false})
    } else if (news.state === 'sent' && !isCover) uploads.set(size, {sent: size, failures: 0, status: null, isRunning: false}) // its message is still to go
    void core.changed()
    if (news.state !== 'going') noteUpload(news, {readyMs: file?.readyMs ?? null, storedMs: file?.storedMs ?? null})
  }))
  const remove = (file: HandedOver) => {
    const at = handedOver.indexOf(file)
    if (at >= 0) handedOver.splice(at, 1) // its message can have been given up before the engine refused it
  }
  const waitingIn = (roomId: string) => itemsIn(roomId).filter(isPending)
  /** Several can have the same name, such as "image.jpg". The last of those that wait is the last that was handed over. */
  const recordOf = ({roomId, transactionId, attachment}: Pick<Message, 'roomId' | 'transactionId' | 'attachment'>): HandedOver | undefined => {
    const filename = attachment?.filename
    const waiting = itemsIn(roomId).filter(item => (isPending(item) || didFail(item)) && read(roomId, item)?.attachment?.filename === filename)
    const at = waiting.findIndex(item => item.transaction_id === transactionId)
    return at < 0 ? undefined : handedOver.filter(file => file.roomId === roomId && file.filename === filename).at(at - waiting.length)
  }
  /** By the room list, which also knows of rooms that weren't opened, but not whether it's a file that waits there. */
  const isWaitingBeside = (roomId: string) => core.rooms().some(({room_id, latest_event: last}) => room_id !== roomId && !!last && (last.sending || last.failed))
  /** The upload for the first message that waits in a room, if it has a file. */
  const uploadIn = (roomId: string): {message: OwnMessage; size: number; isCover: boolean; upload: Upload} | null => {
    const [first] = waitingIn(roomId)
    const message = first && read(roomId, first)
    if (!message?.attachment) return null
    const file = recordOf(message)
    if (!file && isWaitingBeside(roomId)) return null
    const isIts = (size: number) => (file ? size === file.size || size === file.cover : !handedOver.some(other => size === other.size || size === other.cover))
    const [size, upload] = [...uploads].findLast(([size]) => isIts(size)) ?? []
    return size === undefined || !upload ? null : {message, size, isCover: size === file?.cover, upload}
  }
  const uploadOf = ({roomId, transactionId}: Message) => {
    const found = uploadIn(roomId)
    return transactionId !== null && found?.message.transactionId === transactionId ? found : null
  }
  const api: ChatApi['uploads'] = {
    notes: readUploadNotes,
    share: message => {
      const found = uploadOf(message)
      return !found || found.isCover ? 0 : found.upload.sent / found.size
    },
    stuck: roomId => {
      const found = uploadIn(roomId)
      return found && found.upload.failures >= TRIES ? {message: alone(found.message), status: found.upload.status, holdsUp: waitingIn(roomId).length > 1} : null
    },
  }
  return {
    api,
    /** Call it right before the engine gets a file, and what it gives if the engine doesn't take it. */
    handOver: (roomId: string, {name: filename, size}: Pick<File, 'name' | 'size'>, cover: number | null, readyMs: number) => {
      for (const one of [size, cover]) if (one !== null && !uploads.get(one)?.isRunning) uploads.delete(one) // it's from an earlier message
      const file: HandedOver = {roomId, filename, size, cover, at: performance.now(), readyMs, storedMs: null}
      handedOver.push(file)
      return () => remove(file)
    },
    /** Call it before a message is given up, and what it gives after that. If it's sent again, it begins anew. */
    givingUp: (message: Message) => {
      const [found, file] = [uploadOf(message), recordOf(message)]
      return () => {
        if (file) remove(file) // or those that wait with the same name would be taken for each other
        if (!found || uploads.get(found.size)?.isRunning) return // a try that's on its way says so itself
        if (uploads.delete(found.size)) noteGivenUp(found.size)
      }
    },
  }
}
