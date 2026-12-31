// What these tests take from the browser scenarios, with types.
import type {MatrixClient, MatrixEvent} from 'matrix-js-sdk'
// @ts-expect-error A script without types.
import * as fixture from '../scripts/browser/fixture.mjs'
// @ts-expect-error A script without types.
import * as timeline from '../scripts/browser/timeline.mjs'

type Note = (who: string, text: string) => void
type Ask = (url: string, options: {method: string}) => Promise<Response>
export const {noteHere, notingRequests, startTimeline} = timeline as {
  noteHere(): Note
  notingRequests(note: Note, who: string, send: Ask): Ask
  startTimeline(): {note: Note; during<T>(work: () => T): T; read(): string}
}

interface People {me: string; friend: string; alice: MatrixClient; bob: MatrixClient; recoveryKey: string; friendsRecoveryKey: string; roomId: string}
export interface EncryptedFile {url: string; key: JsonWebKey; iv: string}
export const {PASSWORD, decrypted, device, encryption, eventsIn, keysInBackup, plainText, post, sendInThread, setUpPeople, setUpRecovery, until, untilHeard, uploadEncrypted, verify} = fixture as {
  PASSWORD: string
  device(homeserver: string, user: string): Promise<MatrixClient>
  encryption: {type: string; state_key: string; content: object}
  eventsIn(client: MatrixClient, roomId: string): MatrixEvent[]
  keysInBackup(client: MatrixClient, wanted: number): Promise<unknown>
  plainText(client: MatrixClient, roomId: string, body: string): Promise<Response>
  post(url: string, token: string | null, body?: object): Promise<Response>
  sendInThread(client: MatrixClient, roomId: string, threadId: string, body: string): Promise<{event_id: string}>
  setUpPeople(homeserver: string, name: string): Promise<People>
  setUpRecovery(client: MatrixClient, user: string): Promise<string>
  until<T>(what: string, check: () => T | Promise<T>, ms?: number): Promise<NonNullable<T>>
  /** What a message has as its `file`. */
  uploadEncrypted(client: MatrixClient, bytes: Uint8Array): Promise<EncryptedFile>
  /** The other way round. Null if the server doesn't have it, for which it waits that long. */
  decrypted(client: MatrixClient, file: EncryptedFile, waitMs?: number): Promise<Buffer | null>
  /** `alice` compares emoji with `bob`, in short. */
  verify(alice: MatrixClient, bob: MatrixClient): Promise<void>
  untilHeard<T>(client: MatrixClient, what: string, check: () => T | Promise<T>, ms?: number): Promise<NonNullable<T>>
}
