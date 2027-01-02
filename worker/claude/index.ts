// @Claude in the friends' group chat: docs/asking-claude.md. This file is the way in: a push from
// the homeserver, a webhook from GitHub, and checks every minute and every hour.
import {workOnLeft, type Door} from '../../merge/door'
import {isHash, MOST_IN_FILE} from '../../shared/codeFile'
import {MOST_IN_PICTURE} from '../../shared/extensionPicture'
import {MOST_SAID, markOfRoom} from '../../shared/workshop'
import type {Database} from '../database'
import {appTokens, parseApp} from './app'
import {answer, ask} from './asking'
import {cloudSessions} from './builder'
import {connectButton} from './button'
import type {Desk} from './desk'
import {connectGitHub, isDeploy, isPushToMain, isSigned, pullsIn} from './github'
import {connectMatrix, fields, TooLarge, type MatrixEvent} from './matrix'
import {isSame} from './hash'
import {readPicture, readRoom} from './reading'
import {isVoice, parseRequest, parseTick} from './request'
import {answerTick, catchUp, look, seeIfLive, worthALook} from './results'
import {connectProposals} from './proposals'
import {connectRuns} from './runs'
import {APP_ID, parseSettings, REPOSITORY} from './settings'
import {withFirstWords} from './spoken'
import {extension, handIn, hear, picture, reportLost} from './talk'

export interface ClaudeEnv {
  DB: Database
  ASSETS: {fetch: typeof fetch}
  CLAUDE_SETTINGS?: string
  CLAUDE_MATRIX_TOKEN?: string
  CLAUDE_TASK_URL?: string
  CLAUDE_TASK_TOKEN?: string
  /** JSON: `App` in app.ts. */
  GITHUB_APP?: string
  GITHUB_WEBHOOK_SECRET?: string
  /** Lets who has it read the room. Without it nobody can. */
  CLAUDE_READ_KEY?: string
  /** The address of the page for merging with a passkey, with a slash at the end. */
  MERGE_PAGE?: string
  /** Another address for GitHub, for tests. */
  GITHUB_API?: string
}

export const CHECK_UP = '7 * * * *'
const MINUTE = 60 * 1000
const HOUR = 60 * MINUTE
const MAX_WEBHOOK = 1_000_000
/** What a session says at once, though JSON can write a character with six. */
const MAX_REPORT = 6 * MOST_SAID + 10_000
const MIN_READ_KEY = 32

/** Null until all secrets are set: without them the feature is off. */
export const openDesk = (env: ClaudeEnv): Desk | null => {
  const {CLAUDE_SETTINGS: json, CLAUDE_MATRIX_TOKEN: matrixToken, CLAUDE_TASK_URL: taskUrl, CLAUDE_TASK_TOKEN: taskToken, GITHUB_APP: app} = env
  if (!json || !matrixToken || !taskUrl || !taskToken || !app) return null
  const settings = parseSettings(json)
  const githubApi = env.GITHUB_API ?? 'https://api.github.com'
  return {
    settings,
    matrix: connectMatrix(settings.homeserver, settings.room, matrixToken),
    github: connectGitHub(appTokens(parseApp(app), githubApi, REPOSITORY), githubApi),
    builder: cloudSessions(taskUrl, taskToken),
    liveVersion: async () => {
      const version = (await (await env.ASSETS.fetch(new Request('https://achat/version.txt'))).text()).trim()
      return /^[0-9a-f]{40}$/.test(version) ? version : null
    },
    mergePage: env.MERGE_PAGE || null,
    runs: connectRuns(env.DB),
    proposals: connectProposals(env.DB),
    now: Date.now(),
  }
}

/** What the page for merging needs. Null where there is none. */
export const openDoor = (env: ClaudeEnv, later: Door['later']): Door | null => {
  const desk = openDesk(env)
  return desk?.mergePage ? {page: desk.mergePage, db: env.DB, main: connectButton(desk), now: desk.now, later} : null
}

export const isForClaude = (body: Record<string, unknown>): boolean => {
  const {devices} = fields(body.notification)
  return Array.isArray(devices) && devices.some(device => fields(device).app_id === APP_ID)
}

const handle = async (desk: Desk, event: MatrixEvent): Promise<void> => {
  const ticked = parseTick(event)
  if (ticked) return answerTick(desk, event, ticked)
  const message = event.content.msgtype === 'm.audio' || isVoice(event) ? await withFirstWords(desk, event) : event
  const request = message && parseRequest(message, desk.settings.claude)
  if (request) await ask(desk, message, request)
}

/** The homeserver pushed something. Anyone can call this, so it only says where to look: who wrote
 *  what, and when, is asked from the homeserver. The status tells it whether to try again. */
export const pushed = async (env: ClaudeEnv, body: Record<string, unknown>): Promise<number> => {
  const {event_id: eventId, room_id: room} = fields(body.notification)
  const desk = openDesk(env)
  if (!desk) return 503
  if (typeof eventId !== 'string' || room !== desk.settings.room) return 200
  let event: MatrixEvent | null = null
  try {
    event = await desk.matrix.event(eventId)
    // Too old for a push that's only late, so somebody dug it up. The homeserver also remembers for a
    // day what we said, so within that time nothing is said twice.
    if (!event || event.sender === desk.settings.claude || desk.now - event.sentAt > 24 * HOUR) return 200
    await handle(desk, event)
    return 200
  } catch (error) {
    console.error('Claude couldn’t handle a message', error)
    if (!event || desk.now - event.sentAt < 5 * MINUTE) return 502
    // The homeserver would try for a day, and keep everything said later waiting behind this.
    return desk.matrix.send(`claude-trouble-${event.id}`, {
      msgtype: 'm.text', 'm.mentions': {user_ids: [event.sender]},
      body: `Sorry, I couldn’t handle your last ${event.type === 'm.reaction' ? '✅' : 'message'}: something I need isn’t answering. Please try again later. If it goes on, one of my tokens may have run out.`,
    }).then(() => 200, failure => {
      // Nobody has heard of it yet, so once more, but not for ever.
      console.error('Claude couldn’t even say so', failure)
      return desk.now - event!.sentAt < HOUR ? 502 : 200
    })
  }
}

/** GitHub waits only ten seconds for an answer and never calls twice, so the work goes to `later`. */
export const webhook = async (env: ClaudeEnv, request: Request, later: (work: Promise<unknown>) => void): Promise<number> => {
  const desk = env.GITHUB_WEBHOOK_SECRET ? openDesk(env) : null
  if (!desk) return 503
  if (!request.headers.get('content-type')?.startsWith('application/json')) return 415 // the webhook's settings also offer a form
  const body = new Uint8Array(await request.arrayBuffer())
  if (body.length > MAX_WEBHOOK) return 413
  if (!await isSigned(body, request.headers.get('x-hub-signature-256'), env.GITHUB_WEBHOOK_SECRET!)) return 401
  const payload: unknown = JSON.parse(new TextDecoder().decode(body))
  const event = request.headers.get('x-github-event')
  const attempt = (work: Promise<unknown>) => later(work.catch(error => console.error('Claude couldn’t follow a webhook', error)))
  for (const number of pullsIn(event, payload)) attempt(look(desk, number))
  // Nobody tells us which pull requests no longer fit then. A few at a time, `lookSoon` finds out.
  if (isPushToMain(event, payload)) await desk.proposals.lookAtAll(desk.now)
  if (isDeploy(event, payload)) attempt(desk.matrix.keepRules()) // the new version may need others
  if (isDeploy(event, payload)) for (const number of await desk.proposals.onTheirWay(desk.now)) attempt(seeIfLive(desk, number))
  return 202
}

/** A session calls about its request. Anyone can call this: its key says which one, and that it may.
 *  `act` returns null if it may not. */
const called = async <T>(env: ClaudeEnv, request: Request, act: (desk: Desk, report: Record<string, unknown>) => Promise<T | null>): Promise<{status: number; body?: T}> => {
  const desk = openDesk(env)
  if (!desk) return {status: 503}
  if (Number(request.headers.get('content-length')) > MAX_REPORT) return {status: 400}
  const text = await request.text()
  let report: Record<string, unknown>
  try {
    if (text.length > MAX_REPORT) return {status: 400}
    report = fields(JSON.parse(text))
  } catch {
    return {status: 400}
  }
  try {
    const body = await act(desk, report)
    return body ? {status: 200, body} : {status: 401}
  } catch (error) {
    console.error('Claude couldn’t listen to a session', error)
    return {status: 502} // so that it says it again
  }
}

export const sessionCalled = (env: ClaudeEnv, request: Request) => called(env, request, hear)
export const pictureWanted = async (env: ClaudeEnv, request: Request) => {
  const answer = await called(env, request, picture)
  return answer.status === 401 ? {status: 404} : answer
}

/** Its code, and in a header the hash that this has to have. */
export const extensionWanted = async (env: ClaudeEnv, request: Request): Promise<{status: number; body?: ReadableStream; hash?: string}> => {
  const {status, body} = await called(env, request, extension)
  return body ? {status, body: body.file, hash: body.hash} : {status: status === 401 ? 404 : status}
}
/** The body is the file itself, which can be far larger than what a session says, so only its length is looked at. That has a header of its own, because a proxy
 *  on the way may send the body without one. */
const handedIn = async (env: ClaudeEnv, request: Request, most: number, hash: string | null): Promise<{status: number; body?: {id: number}}> => {
  const desk = openDesk(env)
  if (!desk) return {status: 503}
  const [, key] = /^Bearer ([0-9a-f]{64})$/.exec(request.headers.get('authorization') ?? '') ?? []
  const size = Number(request.headers.get('achat-size'))
  if (!key || !request.body || !Number.isSafeInteger(size) || size < 1 || size > most) return {status: 400}
  try {
    const body = await handIn(desk, key, request.body, size, hash)
    return body === 'enough' ? {status: 429} : body ? {status: 200, body} : {status: 401}
  } catch (error) {
    console.error('Claude couldn’t hand on an extension or a picture of one', error)
    return {status: error instanceof TooLarge ? 413 : 502}
  }
}
export const extensionHandedIn = async (env: ClaudeEnv, request: Request) => {
  const hash = request.headers.get('achat-hash')
  return isHash(hash) ? handedIn(env, request, MOST_IN_FILE, hash) : {status: 400}
}
export const extensionPictureHandedIn = (env: ClaudeEnv, request: Request) => handedIn(env, request, MOST_IN_PICTURE, null)

/** The owner's own Claude sessions read along. Without the right key, the answer is the one for an address that isn't there. */
const readAlong = async <T>(env: ClaudeEnv, request: Request, read: (desk: Desk) => Promise<T | null>): Promise<{status: number; body?: T}> => {
  const {CLAUDE_READ_KEY: key = ''} = env
  const [, given = ''] = /^Bearer (.+)$/.exec(request.headers.get('authorization') ?? '') ?? []
  const desk = key.length >= MIN_READ_KEY && await isSame(given, key) ? openDesk(env) : null
  if (!desk) return {status: 404}
  try {
    const body = await read(desk)
    return body ? {status: 200, body} : {status: 404}
  } catch (error) {
    console.error('Claude couldn’t read the room', error)
    return {status: 502}
  }
}
export const roomRead = (env: ClaudeEnv, request: Request, from: string | null) => readAlong(env, request, desk => readRoom(desk, from))
export const roomPicture = (env: ClaudeEnv, request: Request, message: string) => readAlong(env, request, desk => readPicture(desk, message))

/** For everybody who has achat, so it doesn't say which room it is. Null while Claude takes no requests. */
export const workshopIs = async (env: ClaudeEnv): Promise<{status: number; body: {room: string | null}}> => {
  const desk = openDesk(env)
  return {status: 200, body: {room: desk && await markOfRoom(desk.settings.room)}}
}

export const checkUp = async (env: ClaudeEnv): Promise<void> => {
  const desk = openDesk(env)
  if (!desk) return
  // One that can't be answered must not keep the others waiting, nor its own result.
  const attempt = <T>(work: Promise<T>) => work.catch(error => void console.error('Claude couldn’t check on a request', error))
  await attempt(reportLost(desk))
  // First, because we may ask others only so much each time, and people wait for this.
  for (const number of await desk.proposals.onTheirWay(desk.now)) await attempt(seeIfLive(desk, number))
  await attempt(desk.matrix.keepRules())
  await attempt(desk.github.tidy(desk.now))
  const recent = await attempt(worthALook(desk))
  for (const number of recent?.numbers ?? []) await attempt(look(desk, number))
  // One that still needs its answer may be done otherwise. The next time, `open` knows.
  await Promise.all((await desk.runs.open(desk.now)).map(run => attempt<unknown>(run.answered_at === null ? answer(desk, run) : catchUp(desk, run, recent?.requests ?? null))))
}

/** How many pull requests to look at in a minute. Reminders are sent by the same call, and share its limit, and so does
 *  what goes live. If that's ever too much, a look fails, and is tried again. */
const SOON = 2
/** How long after a merge to look every minute whether it's live. After that, the hourly check does. */
const SOON_LIVE = 3 * HOUR

/** Every minute: goes on with approvals that were cut off, says what is live (GitHub calls only once when a deploy is over,
 *  and that can reach the version before), and looks at pull requests that a push to the main branch may have changed, or
 *  that couldn't be looked at before. */
export const lookSoon = async (env: ClaudeEnv): Promise<void> => {
  const desk = openDesk(env)
  if (!desk) return
  if (desk.mergePage && await workOnLeft({db: env.DB, main: connectButton(desk), now: desk.now})) return // the rest comes a minute later
  for (const number of await desk.proposals.onTheirWay(desk.now, SOON_LIVE))
    await seeIfLive(desk, number).catch(error => console.error('Claude couldn’t see yet whether something is live', error))
  for (const number of await desk.proposals.due(desk.now, SOON))
    await look(desk, number).catch(error => console.error('Claude couldn’t look at a pull request yet', error))
}
