// A running session and its thread. Nothing can call a session, so the session calls us, between
// any two things it does (scripts/cloud-hook.mjs): it says what it's doing, and gets what was
// written in the thread meanwhile. It works for any builder whose sessions can make a web request.
import {LINK, withoutInvisible} from './request'
import {say, showInstead, tellAsker, type Desk} from './desk'
import type {Run} from './runs'

const MINUTE = 60 * 1000
/** Longer than any one thing that a session does without calling. */
const SILENCE = 20 * MINUTE
const KEY_LASTS = 3 * 24 * 60 * MINUTE
const SHOWN_STEPS = 8
const MAX_STEP = 200
const MAX_SAID = 6000

const hex = (bytes: Uint8Array) => [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('')
const hashOf = async (key: string) => hex(new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(key))))

/** With the key, a session can write in its request's thread and read what's written there for it. Nothing else.
 *  The database has only its hash. */
export const createKey = async () => {
  const key = hex(crypto.getRandomValues(new Uint8Array(32)))
  return {key, hash: await hashOf(key)}
}

/** Whether what's written in the thread now would reach its session. */
export const isListening = (run: Run, now: number): boolean =>
  run.state !== 'failed' && run.ended_at === null && run.stop_at === null && now - Math.max(run.created_at, run.heard_at ?? 0) < SILENCE

export const isStop = (text: string): boolean => text.replace(LINK, '').replace(/@?claude\S*/i, '').replace(/[\s:,.!]+/g, '').toLowerCase() === 'stop'

export interface Reply {
  follow_ups: {id: number; text: string; refers_to: string[]}[]
  stop: boolean
}

/** Shows the steps in Claude's first answer, by editing it: that notifies nobody. */
const showSteps = async (desk: Desk, run: Run, ending = ''): Promise<void> => {
  if (!run.answer_id) return
  const steps = JSON.parse(run.steps) as string[]
  const earlier = steps.length - SHOWN_STEPS
  const lines = steps.map((step, i) => `${ending || i < steps.length - 1 ? '✓' : '▸'} ${step}`).slice(-SHOWN_STEPS)
  const list = [...(earlier > 0 ? [`(${earlier} earlier)`] : []), ...lines].join('\n')
  await showInstead(desk, run.answer_id, `${run.id}-${steps.length}-${desk.now}`, [run.answer, list, ending].filter(Boolean).join('\n\n'))
    .catch(error => console.error('Couldn’t show what a session is doing', error))
}

const line = (value: unknown, max: number) => {
  const text = typeof value === 'string' ? withoutInvisible(value).replace(/\s+/g, ' ').trim() : ''
  return text.length > max ? `${text.slice(0, max)}…` : text
}

/** A session called. `report` can be anything. Null if its key is wrong or too old. */
export const hear = async (desk: Desk, report: Record<string, unknown>): Promise<Reply | null> => {
  const {runs, matrix, now} = desk
  const {key, doing, said, state} = report
  let run = typeof key === 'string' ? await runs.byKey(await hashOf(key)) : null
  if (!run || now - run.created_at > KEY_LASTS) return null

  const {id, text} = typeof said === 'object' && said !== null ? said as Record<string, unknown> : {}
  const words = typeof text === 'string' ? withoutInvisible(text).trim().slice(0, MAX_SAID) : ''
  if (words && typeof id === 'string' && /^[\w-]{1,64}$/.test(id)) await tellAsker(desk, run, `said-${id}`, `From the session:\n${words}`) // not our own findings

  const nothing = {follow_ups: [], stop: false}
  const canAct = state === 'listening' || state === 'leaving' // or it's a part of the session, or a command in it
  if (run.stop_at !== null) {
    // Each time, because an answer can get lost.
    if (canAct && run.ended_at === null && await runs.end(run, now)) await showSteps(desk, run, 'Stopped. To go on, write “@Claude …” here, which starts a new session.')
    return {follow_ups: [], stop: canAct}
  }
  const step = line(doing, MAX_STEP)
  if (step) run = await runs.addStep(run, step)
  // Somebody can wake it on Anthropic's page after it ended.
  if (step || (run.ended_at !== null && state !== 'leaving')) await showSteps(desk, run)
  if (!canAct) {
    await runs.heard(run, now)
    return nothing
  }
  const seen = Number.isSafeInteger(report.seen) ? report.seen as number : 0
  for (const {event_id: event} of await runs.taken(run, seen, now)) await matrix.react(`claude-seen-${event}`, event, '👀').catch(() => {})
  if (state === 'leaving' && await runs.end(run, now)) {
    await showSteps(desk, run, 'This session has ended. To go on, write “@Claude …” here, which starts a new one.')
    return nothing
  }
  await runs.heard(run, now)
  return {follow_ups: (await runs.waiting(run)).map(({id: number, text: words_, refers_to: others}) => ({id: number, text: words_, refers_to: JSON.parse(others) as string[]})), stop: false}
}

/** Says so when a session went away without what was written for it. */
export const reportLost = async (desk: Desk): Promise<void> => {
  for (const {id, thread_id: thread, event_id: event, sender, text} of await desk.runs.lost(desk.now - SILENCE)) {
    await say(desk, thread, `lost-${event}`, `“${line(text, 60)}” didn’t reach the session, which has gone silent. To have it done, ask again with @Claude, which starts a new one.`, [sender])
    await desk.runs.giveUp(id, desk.now)
  }
}
