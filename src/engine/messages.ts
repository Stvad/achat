import type {EditNews} from './editWatch'
import type {CoreEvent, SendAttachmentRequest} from './generated/protocol'
import type {ReceiptNews} from './receiptWatch'
import type {SearchRequest} from './searchIndex'
import type {SyncState} from './syncBrake'
import type {DeliveryNews, DeliveryPlace, UploadNews} from './uploads'

export type EngineRequest =
  | {kind: 'call'; method: string; params: unknown}
  | {kind: 'media'; source: string; within: number}
  | {kind: 'upload'; mime: string; bytes: Uint8Array<ArrayBuffer>}
  | {kind: 'linkPicture'; roomId: string; bytes: Uint8Array<ArrayBuffer>}
  | {kind: 'hasMedia'; address: string}
  | {kind: 'getFile'; address: string; most: number}
  | {kind: 'putFile'; bytes: Uint8Array<ArrayBuffer>}
  /** Calls off another one. */
  | {kind: 'callOff'; call: number}
  /** `size` is the file's alone. */
  | {kind: 'attachment'; details: AttachmentDetails; bytes: Uint8Array<ArrayBuffer>; size: number; mayFollow: boolean}
  | {kind: 'dropDelivery'; address: string}
  | {kind: 'placeDelivery'; address: string; place: DeliveryPlace}
  | {kind: 'sendAgain'; address: string}
  | {kind: 'inBackground'; address: string; is: boolean}
  | {kind: 'online'}
  /** The worker that `searchIndex` asked for. */
  | {kind: 'searchFailed'}
  | {kind: 'shutdown'}

/** The engine fills in whatever is left out. */
export type AttachmentDetails = Pick<SendAttachmentRequest, 'room_id' | 'filename' | 'mime'> & Partial<SendAttachmentRequest>

export type EngineReply =
  | {id: number; value: unknown}
  | {id: number; error: string}
  /** How many bytes of a file have come, or gone out. */
  | {call: number; bytes: number}
  | {events: CoreEvent[]}
  | {log: string}
  | {sync: SyncState}
  | {roomsAnswered: boolean}
  | {editNews: EditNews}
  | {receipts: readonly ReceiptNews[]}
  /** Which entry of the account's data the engine gets from a copy (listCopies.ts). */
  | {copyOf: string}
  | {upload: UploadNews | DeliveryNews}
  /** Only the page can ask the browser. The answer is `inBackground`. */
  | {askBackground: string; isTooLong: boolean}
  | {deletionRefused: string}
  /** Only the page can start that worker. */
  | {searchIndex: SearchRequest}
  | {loaded: number}
  | {crashed: string}
