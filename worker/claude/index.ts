// @Claude in the friends' group chat: docs/asking-claude.md. This file is the way in: a push from
// the homeserver, a webhook from GitHub, and an hourly check.
import type {Database} from '../database'
import {answer, ask} from './asking'
import {cloudSessions} from './builder'
import type {Desk} from './desk'
import {connectGitHub, isSigned, pullsIn} from './github'
import {connectMatrix, fields} from './matrix'
import {parseApproval, parseRequest} from './request'
import {approve, catchUp, lookAt} from './results'
import {connectRuns} from './runs'
import {APP_ID, parseSettings} from './settings'

export interface ClaudeEnv {
  DB: Database
  CLAUDE_SETTINGS?: string
  CLAUDE_MATRIX_TOKEN?: string
  CLAUDE_TASK_URL?: string
  CLAUDE_TASK_TOKEN?: string
  GITHUB_TOKEN?: string
  GITHUB_WEBHOOK_SECRET?: string
  /** Another address for GitHub, for tests. */
  GITHUB_API?: string
}

export const CHECK_UP = '7 * * * *'
const MAX_WEBHOOK = 1_000_000

/** Null until all secrets are set: without them the feature is off. */
const openDesk = (env: ClaudeEnv): Desk | null => {
  const {CLAUDE_SETTINGS: json, CLAUDE_MATRIX_TOKEN: matrixToken, CLAUDE_TASK_URL: taskUrl, CLAUDE_TASK_TOKEN: taskToken, GITHUB_TOKEN: githubToken} = env
  if (!json || !matrixToken || !taskUrl || !taskToken || !githubToken) return null
  const settings = parseSettings(json)
  return {
    settings,
    matrix: connectMatrix(settings.homeserver, settings.room, matrixToken),
    github: connectGitHub(githubToken, env.GITHUB_API),
    builder: cloudSessions(taskUrl, taskToken),
    runs: connectRuns(env.DB),
    now: Date.now(),
  }
}

export const isForClaude = (body: Record<string, unknown>): boolean => {
  const {devices} = fields(body.notification)
  return Array.isArray(devices) && devices.some(device => fields(device).app_id === APP_ID)
}

/** The homeserver pushed something. Anyone can call this, so it only says where to look: who wrote
 *  what is asked from the homeserver. The status tells it whether to try again, which it does for a day. */
export const pushed = async (env: ClaudeEnv, body: Record<string, unknown>): Promise<number> => {
  const {event_id: eventId, room_id: room} = fields(body.notification)
  try {
    const desk = openDesk(env)
    if (!desk) return 503
    if (typeof eventId !== 'string' || room !== desk.settings.room) return 200
    const event = await desk.matrix.event(eventId)
    if (!event || event.sender === desk.settings.claude) return 200
    const approved = parseApproval(event)
    if (approved) await approve(desk, event, approved)
    const request = parseRequest(event, desk.settings.claude)
    if (request) await ask(desk, event, request)
    return 200
  } catch (error) {
    console.error('Claude couldn’t handle a message', error)
    return 502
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
  for (const number of pullsIn(request.headers.get('x-github-event'), payload))
    later(lookAt(desk, number).catch(error => console.error('Claude couldn’t look at a pull request', error)))
  return 202
}

export const checkUp = async (env: ClaudeEnv): Promise<void> => {
  const desk = openDesk(env)
  const open = await desk?.runs.open(desk.now)
  if (!desk || !open?.length) return
  const recent = await desk.github.recentPulls()
  const outcomes = await Promise.allSettled(open.map(async run => {
    await answer(desk, run)
    if (run.state !== 'failed') await catchUp(desk, await desk.runs.byId(run.id) ?? run, recent)
  }))
  const failures = outcomes.filter(outcome => outcome.status === 'rejected')
  if (failures.length) throw new AggregateError(failures.map(failure => failure.reason), 'Some requests couldn’t be checked on')
}
