import type {CoreEvent} from './generated/protocol'

export type EngineRequest =
  | {kind: 'call'; method: string; params: unknown}
  | {kind: 'media'; source: string}
  | {kind: 'attachment'; details: AttachmentDetails; bytes: Uint8Array<ArrayBuffer>}
  | {kind: 'shutdown'}

/** The engine's own names for these. */
export interface AttachmentDetails {
  room_id: string
  filename: string
  mime: string
}

export type EngineReply =
  | {id: number; value: unknown}
  | {id: number; error: string}
  | {events: CoreEvent[]}
  | {log: string}
  | {crashed: string}
