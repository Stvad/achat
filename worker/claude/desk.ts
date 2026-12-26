// What every part of this needs at hand, and how Claude talks in the room.
import type {Builder} from './builder'
import type {Deployer} from './deployer'
import type {GitHub} from './github'
import type {Fields, Matrix} from './matrix'
import type {Run, Runs} from './runs'
import type {Settings} from './settings'

export interface Desk {
  settings: Settings
  matrix: Matrix
  github: GitHub
  builder: Builder
  /** Null while deploying is done by hand. */
  deployer: Deployer | null
  runs: Runs
  now: number
}

export const inThread = (thread: string) => ({
  'm.relates_to': {rel_type: 'm.thread', event_id: thread, is_falling_back: true, 'm.in_reply_to': {event_id: thread}},
})

/** Says something in a thread. `txn` names the occasion, so doing it again after a failure or a
 *  repeated call doesn't say it twice. */
export const say = ({matrix}: Desk, thread: string, txn: string, body: string, notify: string[] = [], more: Fields = {}): Promise<string> =>
  // Not m.notice, the usual type for programs: it doesn't notify anyone.
  matrix.send(`claude-${txn}`, {msgtype: 'm.text', body, 'm.mentions': notify.length ? {user_ids: notify} : {}, ...inThread(thread), ...more})

export const tellAsker = (desk: Desk, run: Run, occasion: string, body: string, alsoNotify: string[] = [], more?: Fields): Promise<string> =>
  say(desk, run.thread_id, `${run.id}-${occasion}`, body, [...new Set([run.asker, ...alsoNotify])], more)
