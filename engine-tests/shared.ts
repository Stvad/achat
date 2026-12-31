// What these tests take from the browser scenarios, with types.
import type {MatrixClient, MatrixEvent} from 'matrix-js-sdk'
// @ts-expect-error A script without types.
import * as fixture from '../scripts/browser/fixture.mjs'
// @ts-expect-error A script without types.
import * as lateness from '../scripts/browser/lateness.mjs'
// @ts-expect-error A script without types.
import * as timeline from '../scripts/browser/timeline.mjs'

type Note = (who: string, text: string) => void
type Ask = (url: string, options: {method: string}) => Promise<Response>
export const {lateHere, lateRequests, withLateness} = lateness as {
  lateHere(): unknown
  lateRequests(late: unknown, who: string, send: Ask): Ask
  withLateness<T>(seed: string, note: Note, work: () => T): T
}
export const {noteHere, notingRequests, startTimeline} = timeline as {
  noteHere(): Note
  notingRequests(note: Note, who: string, send: Ask): Ask
  startTimeline(): {note: Note; during<T>(work: () => T): T; read(): string}
}

interface People {me: string; friend: string; alice: MatrixClient; bob: MatrixClient; recoveryKey: string; friendsRecoveryKey: string; roomId: string}
export const {PASSWORD, device, encryption, eventsIn, keysInBackup, plainText, post, sendInThread, setUpPeople, setUpRecovery, until, untilHeard} = fixture as {
  PASSWORD: string
  device(homeserver: string, user: string): Promise<MatrixClient>
  encryption: {type: string; state_key: string; content: object}
  eventsIn(client: MatrixClient, roomId: string): MatrixEvent[]
  keysInBackup(client: MatrixClient, wanted: number): Promise<unknown>
  plainText(client: MatrixClient, roomId: string, body: string): Promise<Response>
  post(url: string, token: string | null, body: object): Promise<Response>
  sendInThread(client: MatrixClient, roomId: string, threadId: string, body: string): Promise<{event_id: string}>
  setUpPeople(homeserver: string, name: string): Promise<People>
  setUpRecovery(client: MatrixClient, user: string): Promise<string>
  until<T>(what: string, check: () => T | Promise<T>, ms?: number): Promise<NonNullable<T>>
  untilHeard<T>(client: MatrixClient, what: string, check: () => T | Promise<T>): Promise<NonNullable<T>>
}
