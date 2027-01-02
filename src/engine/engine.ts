import {goOnInBackground, isInBackground, stopInBackground} from './background'
import type {EditNews} from './editWatch'
import {createRpc, type CoreEvent, type Rpc, type RpcError} from './generated/protocol'
import type {AttachmentDetails, EngineReply, EngineRequest} from './messages'
import {noteSearchIndex, startSearchWorker} from './searchIndex'
import type {ReceiptNews} from './receiptWatch'
import type {SyncState} from './syncBrake'
import type {DeliveryNews, DeliveryPlace, UploadNews} from './uploads'

/** The engine refused or failed. `code` is one of its documented reasons. */
export class EngineError extends Error {
  readonly code: string
  /** What the server calls it, such as `M_FORBIDDEN`. Null if it isn't the Matrix server that refused. */
  readonly errcode: string | null
  /** The HTTP status. Null if nothing came back, or it isn't about a request. */
  readonly status: number | null
  /** How long the server wants to be left alone, if it said so. */
  readonly retryAfterMs: number | null
  /** Nothing came back, or a refusal that isn't the Matrix server's. A failure on the way to it (502, 504) is none of these:
   *  the server may only be slow with this one. */
  readonly isUnreachable: boolean
  /** Whether the engine says what went wrong. If not, the code is all there is to know. */
  readonly isExplained: boolean

  constructor(method: string, reason: string) {
    let detail: Partial<RpcError> = {}
    try {
      detail = JSON.parse(reason) as RpcError
    } catch {
      // Not one of its own errors, for example a failed download.
    }
    const frames = detail.report?.frames.map(frame => frame.message).join(': ')
    const http = detail.report?.http // none if it isn't about a request
    const hasNoAnswer = detail.code === 'unavailable' && http?.status === null
    /** The engine goes by the status alone. A firewall, a proxy or a hotel's network says 403 too, and knows nothing about Matrix. */
    const isFromElsewhere = !!http && http.errcode === null && (detail.code === 'denied' || detail.code === 'not_found')
    super(hasNoAnswer ? 'There’s no connection to the server.'
      : detail.code === 'identity_changed' ? 'Someone here has a new identity since you verified them, so nothing was sent.'
        : `${method}: ${frames || detail.code || reason}`)
    this.code = isFromElsewhere ? 'unavailable' : detail.code ?? 'failed'
    this.errcode = http?.errcode ?? null
    this.status = http?.status ?? null
    this.isUnreachable = hasNoAnswer || isFromElsewhere
    this.isExplained = !!detail.report
    this.retryAfterMs = ('retry_after_ms' in detail && detail.retry_after_ms) || null
  }
}

export interface AttachmentThumbnail {
  /** Must be a JPEG: the engine declares it as one. */
  file: Blob
  width: number
  height: number
}

/** For a file that can take a while. */
export interface Following {
  /** Called with how many bytes of it have come or gone out. */
  onProgress?: (bytes: number) => void
  signal?: AbortSignal
}

export interface Engine {
  /** Every call the engine offers, typed. */
  rpc: Rpc
  /** The whole file, or with `within` a picture made to fit that many pixels, if the server can make one. */
  media(source: string, within?: number): Promise<Uint8Array<ArrayBuffer>>
  /** Puts a file on the server as it is, and gives its address. For pictures of rooms and people, and the code of extensions (src/chat/codeFiles.ts). */
  upload(file: Blob): Promise<string>
  /** Has the engine put the picture of a link's preview on the server, encrypted if the chat is, and gives the address by which it finds it again
   *  for a message (linkPictures.ts). If that fails, the message goes without the picture. */
  uploadLinkPicture(roomId: string, picture: Uint8Array<ArrayBuffer>): Promise<string>
  /** Whether the server has the file at this address. Null if that can't be found out. */
  hasMedia(address: string): Promise<boolean | null>
  /** A file as it is on the server, past the engine's own memory (largeFiles.ts). Rejects if it has more than `most` bytes. */
  getFile(address: string, most: number, following?: Following): Promise<Uint8Array<ArrayBuffer>>
  /** Puts one there as it is, and gives its address. `bytes` can't be used afterwards. */
  putFile(bytes: Uint8Array<ArrayBuffer>, following?: Following): Promise<string>
  /** With `mayFollow`, a large file's message can go out before the server has the file (deliveries.ts). */
  sendAttachment(details: AttachmentDetails, file: Blob, thumbnail: AttachmentThumbnail | null, mayFollow?: boolean): Promise<void>
  onEvent(listener: (event: CoreEvent) => void): () => void
  /** Calls back when syncing gets into trouble, and out of it. */
  onSyncState(listener: (state: SyncState) => void): () => void
  /** Calls back when the engine has worked through an answer of the server about rooms, which the messages in it
   *  follow a moment later, and with false when there was none. At once if the last one was an answer. */
  onRoomsAnswered(listener: (answered: boolean) => void): () => void
  /** Calls back when an edit of a message is sent, and when the server has taken it, or won't ever. */
  onEditNews(listener: (news: EditNews) => void): () => void
  /** Calls back when somebody has read further in a room, also one that isn't open. The engine has stored it by then. */
  onReceipts(listener: (news: readonly ReceiptNews[]) => void): () => void
  /** Calls back with an entry of the account's data that `sealedData` is about to give from a copy, for want of a connection (listCopies.ts). */
  onCopy(listener: (type: string) => void): () => void
  /** Calls back when a file on its way to the server gets on, fails or is over. */
  onUpload(listener: (news: UploadNews | DeliveryNews) => void): () => void
  /** For a file that's delivered after its message (deliveries.ts), by its `mxc:` address: stops that, and forgets it. */
  dropDelivery(address: string): Promise<void>
  /** Says which message it's for, so that this is known after a restart, too. */
  placeDelivery(address: string, place: DeliveryPlace): Promise<void>
  /** Whether there's a file here whose message is out, and which the server doesn't have yet. */
  hasUndelivered(): boolean
  /** Puts one that the server refused there under a new address, and gives that. */
  sendAgain(address: string): Promise<string>
  /** Calls back with the server's id of a message, reaction or the like that the server wouldn't delete. The engine has given up on it. */
  onDeletionRefused(listener: (eventId: string) => void): () => void
  /** Calls back with how much of the engine has arrived, in percent, when it comes over the network. */
  onLoaded(listener: (percent: number) => void): () => void
  /** Calls back once if the engine crashes. It can't be used after that. */
  onCrash(listener: (message: string) => void): () => void
  /** Finishes writing, then ends the engine. Another one must not start before this resolves.
   *  `atOnce` is for when one already has: then nothing may be written any more. */
  stop(atOnce?: boolean): Promise<void>
}

/** For a message that the engine was to send again or let go of: it has sent it, or let go of it before. */
export const isNotWaiting = (error: unknown) => error instanceof EngineError && error.code === 'unknown_local_echo'

/** The engine first ends its tasks (up to 5 seconds), waits for its search index without a limit, and ends its syncing (up to 10). Cutting that off costs
 *  no login (engine-tests/endedWithLogin.test.ts): a newer one is on the device before the engine gets it, and signing in fails if it can't be
 *  saved. Less than `ENDS_WITHIN_MS` in soleTab.ts. */
const STOP_MS = 20_000

/** The engine reads the sizes of the file and its thumbnail (8 bytes each) and the thumbnail's
 *  width and height (4 bytes each) before the files themselves. */
export const frameAttachment = async (file: Blob, thumbnail: AttachmentThumbnail | null): Promise<Uint8Array<ArrayBuffer>> => {
  const header = new DataView(new ArrayBuffer(24))
  header.setBigUint64(0, BigInt(file.size), true)
  if (thumbnail) {
    header.setBigUint64(8, BigInt(thumbnail.file.size), true)
    header.setUint32(16, thumbnail.width, true)
    header.setUint32(20, thumbnail.height, true)
  }
  return new Uint8Array(await new Blob([header, file, ...(thumbnail ? [thumbnail.file] : [])]).arrayBuffer())
}

export const startEngine = (): Engine => {
  noteSearchIndex()
  const worker = new Worker(new URL('./worker.ts', import.meta.url), {type: 'module'})
  const waiting = new Map<number, {method: string; resolve: (value: unknown) => void; reject: (error: Error) => void}>()
  const following = new Map<number, (bytes: number) => void>()
  const eventListeners = new Set<(event: CoreEvent) => void>()
  const crashListeners = new Set<(message: string) => void>()
  const syncListeners = new Set<(state: SyncState) => void>()
  const answerListeners = new Set<(answered: boolean) => void>()
  const editListeners = new Set<(news: EditNews) => void>()
  const uploadListeners = new Set<(news: UploadNews | DeliveryNews) => void>()
  /** The last of each that isn't over. What an earlier run left goes on at once, and whoever listens comes a moment later. */
  const deliveries = new Map<string, DeliveryNews>()
  const deletionListeners = new Set<(eventId: string) => void>()
  const copyListeners = new Set<(type: string) => void>()
  /** The engine sends what it still has as soon as it runs, and the chat is there a moment later. */
  const earlyNews: EditNews[] = []
  const receiptListeners = new Set<(news: readonly ReceiptNews[]) => void>()
  /** What came before anybody listened. */
  const earlyReceipts: ReceiptNews[] = []
  const loadedListeners = new Set<(percent: number) => void>()
  let roomsAnswered = false
  let lastId = 0
  let ended: string | null = null
  let searchWorker: Worker | undefined

  const sayOnline = () => void ask('online', {kind: 'online'}).catch(() => {})
  addEventListener('online', sayOnline)
  const isOver = (address: string) => {
    deliveries.delete(address)
    stopInBackground(address).catch(error => console.warn('A file may still be delivered in the background', error))
  }
  /** Whoever leaves may close achat, or the phone puts it to sleep. The browser goes on where it can, and the service worker with what's left (public/sw/deliveries.js). */
  const handOff = () => {
    if (document.visibilityState === 'hidden' && [...deliveries.values()].some(({state}) => state !== 'lost')) {
      navigator.serviceWorker?.controller?.postMessage('deliver')
      goOnInBackground().catch(error => console.warn('A file can’t go on in the background', error))
    }
  }
  document.addEventListener('visibilitychange', handOff)
  const end = (reason: string) => {
    if (ended) return
    ended = reason
    removeEventListener('online', sayOnline)
    document.removeEventListener('visibilitychange', handOff)
    worker.terminate()
    searchWorker?.terminate()
    waiting.forEach(({method, reject}) => reject(new EngineError(method, reason)))
    waiting.clear()
  }
  const crash = (message: string) => {
    if (ended) return
    end(message)
    crashListeners.forEach(listener => listener(message))
  }

  worker.onerror = event => crash(event.message || 'The engine stopped unexpectedly.')
  worker.onmessage = ({data}: MessageEvent<EngineReply>) => {
    if ('events' in data) return data.events.forEach(event => eventListeners.forEach(listener => listener(event)))
    if ('crashed' in data) return crash(data.crashed)
    if ('log' in data) return console.warn(data.log)
    if ('loaded' in data) return loadedListeners.forEach(listener => listener(data.loaded))
    if ('sync' in data) return syncListeners.forEach(listener => listener(data.sync))
    if ('editNews' in data) {
      if (!editListeners.size) earlyNews.push(data.editNews)
      return editListeners.forEach(listener => listener(data.editNews))
    }
    if ('receipts' in data) {
      if (!receiptListeners.size) earlyReceipts.push(...data.receipts)
      return receiptListeners.forEach(listener => listener(data.receipts))
    }
    if ('copyOf' in data) return copyListeners.forEach(listener => listener(data.copyOf))
    if ('askBackground' in data) {
      const {askBackground: address, isTooLong} = data
      return void isInBackground(address, isTooLong).catch(() => false).then(is => ask('inBackground', {kind: 'inBackground', address, is})).catch(() => {})
    }
    if ('upload' in data) {
      const {upload} = data
      const isNew = upload.address !== undefined && !deliveries.has(upload.address)
      if (upload.address !== undefined) {
        if (upload.state === 'sent' || upload.state === 'cancelled') isOver(upload.address)
        else deliveries.set(upload.address, upload)
        if (isNew) handOff() // such as a video that was made smaller meanwhile
      }
      return uploadListeners.forEach(listener => listener(upload))
    }
    if ('searchIndex' in data) {
      if (!ended) searchWorker = startSearchWorker(data.searchIndex, () => void ask('searchFailed', {kind: 'searchFailed'}).catch(() => {}))
      return
    }
    if ('deletionRefused' in data) return deletionListeners.forEach(listener => listener(data.deletionRefused))
    if ('roomsAnswered' in data) {
      roomsAnswered = data.roomsAnswered
      return answerListeners.forEach(listener => listener(roomsAnswered))
    }
    if ('call' in data) return following.get(data.call)?.(data.bytes)
    const call = waiting.get(data.id)
    waiting.delete(data.id)
    if ('error' in data) call?.reject(new EngineError(call.method, data.error))
    else call?.resolve(data.value)
  }

  const ask = <T>(method: string, request: EngineRequest, transfer: Transferable[] = []): Promise<T> =>
    new Promise((resolve, reject) => {
      if (ended) return reject(new EngineError(method, ended))
      const id = ++lastId
      waiting.set(id, {method, resolve: resolve as (value: unknown) => void, reject})
      worker.postMessage({id, request}, transfer)
    })

  const follow = async <T>(method: string, request: EngineRequest, {onProgress, signal}: Following, transfer: Transferable[] = []): Promise<T> => {
    signal?.throwIfAborted()
    const answer = ask<T>(method, request, transfer)
    const call = lastId
    const callOff = () => void ask('callOff', {kind: 'callOff', call}).catch(() => {})
    if (onProgress) following.set(call, onProgress)
    signal?.addEventListener('abort', callOff)
    try {
      return await answer
    } finally {
      following.delete(call)
      signal?.removeEventListener('abort', callOff)
    }
  }
  const listen = <T>(listeners: Set<T>, listener: T) => {
    listeners.add(listener)
    return () => void listeners.delete(listener)
  }

  return {
    rpc: createRpc((method: string, params: unknown) => ask(method, {kind: 'call', method, params})),
    media: (source, within = 0) => ask('media', {kind: 'media', source, within}),
    upload: async file => {
      const bytes = new Uint8Array(await file.arrayBuffer())
      return ask('upload', {kind: 'upload', mime: file.type, bytes}, [bytes.buffer])
    },
    uploadLinkPicture: (roomId, bytes) => ask('linkPicture', {kind: 'linkPicture', roomId, bytes}, [bytes.buffer]),
    hasMedia: address => ask('hasMedia', {kind: 'hasMedia', address}),
    getFile: (address, most, how = {}) => follow('getFile', {kind: 'getFile', address, most}, how),
    putFile: (bytes, how = {}) => follow('putFile', {kind: 'putFile', bytes}, how, [bytes.buffer]),
    sendAttachment: async (details, file, thumbnail, mayFollow = false) => {
      const bytes = await frameAttachment(file, thumbnail)
      await ask('attachment', {kind: 'attachment', details, bytes, size: file.size, mayFollow}, [bytes.buffer])
    },
    onEvent: listener => listen(eventListeners, listener),
    onSyncState: listener => listen(syncListeners, listener),
    onRoomsAnswered: listener => {
      if (roomsAnswered) listener(true)
      return listen(answerListeners, listener)
    },
    onCopy: listener => listen(copyListeners, listener),
    onEditNews: listener => {
      earlyNews.splice(0).forEach(listener)
      return listen(editListeners, listener)
    },
    onReceipts: listener => {
      const early = earlyReceipts.splice(0)
      if (early.length) listener(early)
      return listen(receiptListeners, listener)
    },
    onUpload: listener => {
      deliveries.forEach(news => listener(news))
      return listen(uploadListeners, listener)
    },
    dropDelivery: address => {
      isOver(address)
      return ask('dropDelivery', {kind: 'dropDelivery', address})
    },
    placeDelivery: (address, place) => ask('placeDelivery', {kind: 'placeDelivery', address, place}),
    hasUndelivered: () => deliveries.size > 0,
    sendAgain: address => ask('sendAgain', {kind: 'sendAgain', address}),
    onDeletionRefused: listener => listen(deletionListeners, listener),
    onLoaded: listener => listen(loadedListeners, listener),
    onCrash: listener => listen(crashListeners, listener),
    stop: async (atOnce = false) => {
      if (ended) return
      if (!atOnce) await Promise.race([ask('shutdown', {kind: 'shutdown'}), new Promise(resolve => setTimeout(resolve, STOP_MS))]).catch(() => {})
      end('The engine was stopped.')
    },
  }
}
