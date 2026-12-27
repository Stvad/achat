import type {EditAnswer} from './editWatch'
import type {CoreEvent, SendAttachmentRequest} from './generated/protocol'
import type {SyncState} from './syncBrake'

export type EngineRequest =
  | {kind: 'call'; method: string; params: unknown}
  | {kind: 'media'; source: string; within: number}
  | {kind: 'upload'; mime: string; bytes: Uint8Array<ArrayBuffer>}
  | {kind: 'attachment'; details: AttachmentDetails; bytes: Uint8Array<ArrayBuffer>}
  | {kind: 'shutdown'}

/** The engine fills in whatever is left out. */
export type AttachmentDetails = Pick<SendAttachmentRequest, 'room_id' | 'filename' | 'mime'> & Partial<SendAttachmentRequest>

export type EngineReply =
  | {id: number; value: unknown}
  | {id: number; error: string}
  | {events: CoreEvent[]}
  | {log: string}
  | {sync: SyncState}
  | {roomsAnswered: boolean}
  | {editAnswered: EditAnswer}
  | {loaded: number}
  | {crashed: string}
