// What these tests take from the browser scenarios, with types.
import type {MatrixClient, MatrixEvent} from 'matrix-js-sdk'
// @ts-expect-error A script without types.
import * as fixture from '../scripts/browser/fixture.mjs'
// @ts-expect-error A script without types.
import * as newcomer from '../scripts/browser/newcomer.mjs'
// @ts-expect-error A script without types.
import * as timeline from '../scripts/browser/timeline.mjs'

type Note = (who: string, text: string) => void
type Ask = (url: string, options: {method: string}) => Promise<Response>
export const {noteHere, notingRequests, startTimeline} = timeline as {
  noteHere(): Note
  notingRequests(note: Note, who: string, send: Ask): Ask
  startTimeline(): {note: Note; during<T>(work: () => T): T; read(): string}
}

interface Keys {identity: string | undefined; backup: string | undefined; recoveryKey: string | undefined}
export const {FOREIGN_BACKUP, keysOnServer, register, seesAsVerified, verificationStep} = newcomer as {
  FOREIGN_BACKUP: object
  keysOnServer(homeserver: string, id: string, token: string | null): Promise<Keys>
  register(homeserver: string, user: string): Promise<{user: string; id: string}>
  /** By what that app has heard by itself. */
  seesAsVerified(client: MatrixClient, id: string, deviceId: string): Promise<boolean>
  /** Which message of a comparison a request sends from device to device, such as `mac`, if it's one. */
  verificationStep(url: string): string | undefined
}

interface People {me: string; friend: string; alice: MatrixClient; bob: MatrixClient; recoveryKey: string; friendsRecoveryKey: string; roomId: string}
export interface EncryptedFile {url: string; key: JsonWebKey; iv: string}
export const {PASSWORD, decrypted, device, encryption, eventsIn, keysInBackup, plainText, post, receiptsIn, sendInThread, setUpPeople, setUpRecovery, until, untilHeard, untilKnowsDevice, uploadEncrypted, verify} = fixture as {
  PASSWORD: string
  device(homeserver: string, user: string, options?: {register?: boolean; named?: string}): Promise<MatrixClient>
  encryption: {type: string; state_key: string; content: object}
  eventsIn(client: MatrixClient, roomId: string): MatrixEvent[]
  keysInBackup(client: MatrixClient, wanted: number): Promise<unknown>
  plainText(client: MatrixClient, roomId: string, body: string): Promise<Response>
  post(url: string, token: string | null, body?: object): Promise<Response>
  /** By message, kind and user id. */
  receiptsIn(client: MatrixClient, roomId: string): Promise<Record<string, Record<string, Record<string, {thread_id?: string}>>>>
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
  untilKnowsDevice(client: MatrixClient, id: string, deviceId: string, ms?: number): Promise<void>
  untilHeard<T>(client: MatrixClient, what: string, check: () => T | Promise<T>, ms?: number): Promise<NonNullable<T>>
}

/** Ten at a time: with more, the homeserver that many tests share stops taking connections for a while. */
export const inTens = async (count: number, send: (i: number) => Promise<unknown>) => {
  for (let sent = 0; sent < count; sent += 10) await Promise.all(Array.from({length: Math.min(10, count - sent)}, (_, i) => send(sent + i)))
}

/** What the server has right now, which the client's own store may not have heard of. Null if there's none. */
export const accountData = async <T>(client: MatrixClient, type: string): Promise<T | null> => {
  const answer = await fetch(`${client.baseUrl}/_matrix/client/v3/user/${encodeURIComponent(client.getUserId()!)}/account_data/${type}`, {headers: {Authorization: `Bearer ${client.getAccessToken()}`}})
  if (!answer.ok && answer.status !== 404) throw new Error(`${answer.status} for ${type}`)
  return answer.ok ? await answer.json() as T : null
}
/** Her direct chats, by the person. */
export const directChats = async (client: MatrixClient) => await accountData<Record<string, string[]>>(client, 'm.direct') ?? {}
export const invitedTo = (client: MatrixClient) => client.getRooms().filter(room => room.getMyMembership() === 'invite').map(({roomId}) => roomId)
