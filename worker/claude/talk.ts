// A running session and its thread. Nothing can call a session, so the session calls us, between
// any two things it does (scripts/cloud-hook.mjs): it says what it's doing, and gets what was
// written in the thread meanwhile. It works for any builder whose sessions can make a web request.
import {hex, sha256} from './hash'
import {quote, say, tellAsker, type Desk} from './desk'
import {LINK, withoutInvisible} from './request'
import type {Run} from './runs'

const MINUTE = 60 * 1000
/** Longer than any one thing that a session does without calling. */
const SILENCE = 20 * MINUTE
const KEY_LASTS = 3 * 24 * 60 * MINUTE
const MAX_STEP = 200
const MAX_SAID = 6000

/** With the key, a session can write in its request's thread and read what's written there for it. Nothing else.
 *  The database has only its hash. */
export const createKey = async () => {
  const key = hex(crypto.getRandomValues(new Uint8Array(32)))
  return {key, hash: await sha256(key)}
}

const isThere = (run: Run) => run.state !== 'failed' && run.ended_at === null && run.stop_at === null
const isRecent = (run: Run, now: number, silence = SILENCE) => now - Math.max(run.created_at, run.heard_at ?? 0) < silence
/** Whether what's written in the thread now would reach its session. */
export const isListening = (run: Run, now: number): boolean => isThere(run) && isRecent(run, now)
/** The session is silent, but may call again. If it doesn't, `reportLost` says so. */
export const mayCallAgain = (run: Run, now: number): boolean => isThere(run) && isRecent(run, now, 3 * 60 * MINUTE)

export const isStop = (text: string, addressed: boolean): boolean =>
  (addressed ? text.replace(LINK, '').replace(/@?claude\S*/i, '') : text).replace(/[\s:,.!]+/g, '').toLowerCase() === 'stop'

/** Its change could still go in, perhaps with a pull request that we haven't heard of yet. */
export const isPending = (run: Run): boolean => run.state === 'working'

/** Stops what `earlier` requests are still about to do, and so again when it's repeated. Returns what to
 *  say about it, or null if there's nothing to stop. */
export const stop = async ({runs, now}: Desk, earlier: Run[]): Promise<string | null> => {
  const going = earlier.filter(run => run.state !== 'failed' && run.ended_at === null && now - run.created_at < KEY_LASTS)
  const stopped = new Set([...going, ...earlier.filter(run => isPending(run) && run.stop_at === null)])
  if (!stopped.size) return null
  for (const run of stopped) await runs.askToStop(run, now)
  return [
    !going.length ? 'The session has ended already.'
      : going.some(run => isRecent(run, now)) ? 'I’ll stop after what I’m doing right now.'
      : 'I’ll stop. I haven’t heard from the session for a while, so if it’s still there, that’s when it next calls.',
    'If there’s a pull request, it waits for a ✅. If you don’t want it, just leave it.',
  ].join(' ')
}

export interface Reply {
  follow_ups: {id: number; text: string; refers_to: string[]}[]
  stop: boolean
}

/** Says how a session is getting on, in a notice, which notifies nobody. Only what the call is really about may fail it, and this isn't. */
const mention = async (desk: Desk, run: Run, occasion: string, body: string): Promise<void> => {
  await say(desk, run.thread_id, `${run.id}-${occasion}`, body, [], {msgtype: 'm.notice'}).catch(error => console.error('Couldn’t say how a session is getting on', error))
}

const line = (value: unknown, max: number) => {
  const text = typeof value === 'string' ? withoutInvisible(value).replace(/\s+/g, ' ').trim() : ''
  return text.length > max ? `${text.slice(0, max)}…` : text
}

/** Posts a session's words, marked as not our own findings: it can say that its checks passed, too. */
const postWords = async (desk: Desk, run: Run, said: unknown): Promise<void> => {
  const {id, text} = typeof said === 'object' && said !== null ? said as Record<string, unknown> : {}
  if (typeof text !== 'string' || typeof id !== 'string' || !/^[\w-]{1,64}$/.test(id)) return
  const words = withoutInvisible(text.slice(0, MAX_SAID)).trim()
  if (!words) return
  await tellAsker(desk, run, `said-${id}`, `The session says:\n${quote(words)}`)
  await desk.runs.keepWords(run, id, words, desk.now)
  await desk.runs.update(run, {said_at: desk.now})
}

/** A session called. `report` can be anything. Null if its key is wrong or too old. */
export const hear = async (desk: Desk, {key, seen, doing, said, state}: Record<string, unknown>): Promise<Reply | null> => {
  const {runs, matrix, now} = desk
  const run = typeof key === 'string' ? await runs.byKey(await sha256(key)) : null
  if (!run || now - run.created_at > KEY_LASTS) return null
  await postWords(desk, run, said)

  const nothing = {follow_ups: [], stop: false}
  const canAct = state === 'listening' || state === 'leaving' // or it's a part of the session, or a command in it
  if (run.stop_at !== null) {
    await runs.heard(run, now)
    // Each time, because an answer can get lost.
    if (canAct && run.ended_at === null && await runs.end(run, now)) await mention(desk, run, 'stopped', 'Stopped. To go on, write “@Claude …” here, which starts a new session.')
    return {follow_ups: [], stop: canAct}
  }
  const step = line(doing, MAX_STEP)
  await runs.heard(run, now) // before saying that it's back, so that an answer to that reaches it
  // Somebody can wake it on Anthropic's page after it ended.
  if (run.ended_at !== null && state !== 'leaving') await mention(desk, run, `back-${run.ended_at}`, 'The session is back.')
  if (step) await mention(desk, run, `step-${await runs.addStep(run, step)}`, `The session says: ${step}`)
  if (!canAct) return nothing

  for (const {event_id: event} of await runs.taken(run, Number.isSafeInteger(seen) ? seen as number : 0, now)) await matrix.react(`claude-seen-${event}`, event, '👀').catch(() => {})
  if (state === 'leaving' && await runs.end(run, now)) {
    // It may say more than once that it's leaving.
    if (run.ended_at === null) await mention(desk, run, `ended-${now}`, 'This session has ended. To go on, write “@Claude …” here, which starts a new one.')
    return nothing
  }
  const waiting = await runs.waiting(run)
  return {follow_ups: waiting.map(({id, text, refers_to: others}) => ({id, text, refers_to: JSON.parse(others) as string[]})), stop: false}
}

/** Says so when a session went away without what was written for it. */
export const reportLost = async (desk: Desk): Promise<void> => {
  for (const {id, thread_id: thread, event_id: event, sender, text} of await desk.runs.lost(desk.now - SILENCE)) {
    await say(desk, thread, `lost-${event}`, `“${line(text, 60)}” didn’t reach the session, which has gone silent. To have it done, ask again here with @Claude, which starts a new one.`, [sender])
    await desk.runs.giveUp(id, desk.now)
  }
}
