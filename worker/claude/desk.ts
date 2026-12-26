// What every part of this needs at hand, and how Claude talks in the room.
import type {Builder} from './builder'
import type {GitHub} from './github'
import {fields, type Fields, type Matrix, type MatrixEvent} from './matrix'
import type {Proposals} from './proposals'
import type {Run, Runs} from './runs'
import type {Role, Settings} from './settings'

export interface Desk {
  settings: Settings
  matrix: Matrix
  github: GitHub
  builder: Builder
  /** The commit that this Worker, and the app beside it, were built from. Null if it can't tell. */
  liveVersion(): Promise<string | null>
  /** Where the owner merges with a passkey. Null until there is such a page. */
  mergePage: string | null
  runs: Runs
  proposals: Proposals
  now: number
}

/** Without what could make it look like something else than it is. */
export const plain = (text: string): string => text
  .replace(/[\u2028\u2029]/g, '\n').replace(/[^\P{Cc}\n]|[\u200e\u200f\u202a-\u202e\u2066-\u2069]/gu, '')
  .replace(/\n\s*\n/g, '\n\n').trim()
/** Marks every line as somebody else's words. The session wrote them, and may have been talked into anything. */
export const quote = (text: string): string => plain(text).replace(/^/gm, '│ ')

export const inThread = (thread: string) => ({
  'm.relates_to': {rel_type: 'm.thread', event_id: thread, is_falling_back: true, 'm.in_reply_to': {event_id: thread}},
})

/** The first message of the thread that a message is in, or itself. */
export const threadOf = ({id, content}: MatrixEvent): string => {
  const {rel_type: relation, event_id: root} = fields(content['m.relates_to'])
  return relation === 'm.thread' && typeof root === 'string' ? root : id
}

/** Says something in a thread. `txn` names the occasion, so doing it again after a failure or a
 *  repeated call doesn't say it twice. */
export const say = ({matrix}: Desk, thread: string, txn: string, body: string, notify: string[] = [], more: Fields = {}): Promise<string> =>
  // Not m.notice, the usual type for programs: it doesn't notify anyone.
  matrix.send(`claude-${txn}`, {msgtype: 'm.text', body, 'm.mentions': notify.length ? {user_ids: notify} : {}, ...inThread(thread), ...more})

/** Says something in passing, in a notice, which notifies nobody. That's never worth failing anything else for. */
export const mention = async (desk: Desk, run: Run, occasion: string, body: string): Promise<void> => {
  await say(desk, run.thread_id, `${run.id}-${occasion}`, body, [], {msgtype: 'm.notice'}).catch(error => console.error('Couldn’t say something in passing', error))
}

/** Changes what one of Claude's messages says. Its reactions and place stay, and nobody is notified. */
export const showInstead = ({matrix}: Desk, id: string, txn: string, body: string): Promise<string> =>
  matrix.send(`claude-${txn}`, {
    msgtype: 'm.text', body: `* ${body}`, 'm.mentions': {},
    'm.new_content': {msgtype: 'm.text', body, 'm.mentions': {}}, 'm.relates_to': {rel_type: 'm.replace', event_id: id},
  })

export const mayAsk = async ({settings, matrix}: Desk, person: string, at: number): Promise<boolean> =>
  person === settings.owner || matrix.invitedBy(person, settings.owner, at)

export const everyone = ({settings}: Desk, may: (role: Role) => boolean): string[] => [...settings.people].filter(([, role]) => may(role)).map(([id]) => id)

export const tellAsker = (desk: Desk, run: Run, occasion: string, body: string, alsoNotify: string[] = [], more?: Fields): Promise<string> =>
  say(desk, run.thread_id, `${run.id}-${occasion}`, body, [...new Set([run.asker, ...alsoNotify])], more)
