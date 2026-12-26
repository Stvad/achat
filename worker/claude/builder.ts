// Starts the work somewhere. The one implementation so far is a Claude Code cloud session on the
// owner's subscription; Managed Agents will be the second (docs/decisions/0007-changing-achat-by-asking.md).
import type {Role} from './settings'

export type Start =
  | {started: true; sessionUrl: string}
  /** `problem` finishes the sentence "I couldn't start: …". */
  | {started: false; problem: string}
  /** No clear answer. It may be running, so it must not be started again. */
  | {started: 'unknown'}

export interface Builder {
  worksFor(role: Role): boolean
  start(brief: string): Promise<Start>
}

const TIMEOUT = 30_000

/** `url` and `token` belong to the API trigger of one scheduled task (https://code.claude.com/docs/en/routines).
 *  It has no idempotency key: every call that gets through starts another session. */
export const cloudSessions = (url: string, token: string): Builder => ({
  // Anthropic doesn't allow running other people's requests on a personal plan.
  worksFor: role => role === 'owner',
  start: async brief => {
    const response = await fetch(url, {
      method: 'POST',
      headers: {Authorization: `Bearer ${token}`, 'anthropic-version': '2026-10-21', 'Content-Type': 'application/json'},
      body: JSON.stringify({text: brief}),
      signal: AbortSignal.timeout(TIMEOUT),
    }).catch(() => null)
    if (!response) return {started: 'unknown'}
    if (response.status === 429) return {started: false, problem: 'the limit on new sessions is reached. Try again in an hour.'}
    if (response.status === 503) return {started: false, problem: 'Anthropic’s servers are overloaded. Try again in a few minutes.'}
    if (response.status >= 400 && response.status < 500)
      return {started: false, problem: `Anthropic refused with error ${response.status}. The scheduled task may be paused, or its token replaced.`}
    const {claude_code_session_url: sessionUrl} = await response.json().catch(() => ({})) as {claude_code_session_url?: unknown}
    return response.ok && typeof sessionUrl === 'string' && sessionUrl.startsWith('https://claude.ai/') ? {started: true, sessionUrl} : {started: 'unknown'}
  },
})
