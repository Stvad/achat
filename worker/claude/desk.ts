// What every part of this needs at hand, and how Claude talks in the room.
import type {Builder} from './builder'
import type {GitHub} from './github'
import {fields, type Fields, type Matrix, type MatrixEvent} from './matrix'
import type {Proposals} from './proposals'
import type {Run, Runs} from './runs'
import type {Settings} from './settings'
import {inWords, quotedIn} from './words'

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

export const inThread = (thread: string) => ({
  'm.relates_to': {rel_type: 'm.thread', event_id: thread, is_falling_back: true, 'm.in_reply_to': {event_id: thread}},
})

/** The first message of the thread that a message is in, or itself. */
export const threadOf = ({id, content}: MatrixEvent): string => {
  const {rel_type: relation, event_id: root} = fields(content['m.relates_to'])
  return relation === 'm.thread' && typeof root === 'string' ? root : id
}

/** Says something in a thread, or in the room if that's null. `txn` names the occasion, so doing it again after a failure or a
 *  repeated call doesn't say it twice. */
export const say = ({matrix}: Desk, thread: string | null, txn: string, body: string, notify: string[] = [], more: Fields = {}): Promise<string> =>
  // Not m.notice, the usual type for programs: it doesn't notify anyone.
  matrix.send(`claude-${txn}`, {msgtype: 'm.text', ...inWords(body), 'm.mentions': notify.length ? {user_ids: notify} : {}, ...(thread !== null && inThread(thread)), ...more})

/** Says something in passing, in a notice, which notifies nobody. That's never worth failing anything else for. */
export const mention = async (desk: Desk, run: Run, occasion: string, body: string): Promise<void> => {
  await say(desk, run.thread_id, `${run.id}-${occasion}`, body, [], {msgtype: 'm.notice'}).catch(error => console.error('Couldn’t say something in passing', error))
}

/** Changes what one of Claude's messages says, and what goes along with it. Its reactions and place stay, and nobody is notified. */
export const showInstead = ({matrix}: Desk, id: string, txn: string, body: string, more: Fields = {}): Promise<string> =>
  matrix.send(`claude-${txn}`, {
    msgtype: 'm.text', body: `* ${body}`, 'm.mentions': {},
    'm.new_content': {msgtype: 'm.text', ...inWords(body, new TextEncoder().encode(JSON.stringify(body)).length), 'm.mentions': {}, ...more}, 'm.relates_to': {rel_type: 'm.replace', event_id: id},
  })

/** What one of Claude's messages quotes, so that it can stay there when the rest of it changes. Nothing
 *  if it was deleted, though its server may still show the last edit. */
export const quotedBy = async ({matrix}: Desk, id: string): Promise<string> => {
  const message = await matrix.event(id)
  return message?.original.body ? quotedIn(String(message.content.body)) : ''
}

/** Whether it's still there to be changed. */
export const isThere = async ({matrix}: Desk, id: string | null): Promise<boolean> => id !== null && !!(await matrix.event(id))?.original.body

/** Changes a message about a pull request, but not what it quotes: that's still there to read, in place of
 *  the one block that `instead` quotes. */
export const showAround = async (desk: Desk, id: string, occasion: string, instead: string): Promise<void> => {
  const words = await quotedBy(desk, id)
  await showInstead(desk, id, `pull-${occasion}-${desk.now}`, words ? instead.replace(quotedIn(instead), () => words) : instead)
}

export const mayAsk = async ({settings, matrix}: Desk, person: string, at: number): Promise<boolean> =>
  person === settings.owner || matrix.invitedBy(person, settings.owner, at)

export const tellAsker = (desk: Desk, run: Run, occasion: string, body: string, alsoNotify: string[] = [], more?: Fields): Promise<string> =>
  say(desk, run.thread_id, `${run.id}-${occasion}`, body, [...new Set([run.asker, ...alsoNotify])], more)
