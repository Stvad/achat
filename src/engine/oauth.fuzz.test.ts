import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {beginOAuth, completeOAuth, isAuthServer, parseOAuthCallback, type AuthServer, type OAuthCallback} from './oauth'

// Coming back from the server's sign-in page. Only the answer to the sign-in this browser began may
// use it up, codes and tokens go nowhere but to the servers it began with, and it ends in a complete
// session or an error in words.

const word = fc.string({unit: 'binary', maxLength: 12})
const some = fc.string({unit: 'binary', minLength: 1, maxLength: 12})
const anything = fc.oneof(fc.anything(), word)
const HOMESERVER = 'https://matrix.example'
const SERVER: AuthServer = {authorization_endpoint: 'https://auth.example/authorize?x=1', token_endpoint: 'https://auth.example/token', registration_endpoint: 'https://auth.example/register'}

fuzz('reads what the server put into the address, and nothing else', 300, fc.property(fc.oneof(fc.constant(''), some), fc.oneof(fc.constant(''), some), fc.boolean(), word, (state, value, refused, noise) => {
  const params = new URLSearchParams(refused ? {state, error: value} : {state, code: value})
  expect(parseOAuthCallback(`#${params}`)).toEqual(!state || !value ? null : refused ? {state, error: value} : {state, code: value})
  const found = parseOAuthCallback(noise)
  if (found) expect(found.state).not.toBe('')
}))

fuzz('takes only servers it can reach safely', 200, fc.property(fc.oneof(anything, fc.record({
  authorization_endpoint: fc.oneof(anything, fc.webUrl()), token_endpoint: fc.oneof(anything, fc.webUrl()), registration_endpoint: fc.oneof(anything, fc.webUrl()),
}, {requiredKeys: []})), value => {
  if (isAuthServer(value)) expect([value.authorization_endpoint, value.token_endpoint, value.registration_endpoint].every(url => url.startsWith('https://'))).toBe(true)
}))

/** Any JSON, but often almost what's expected. */
const json = (fields: Record<string, fc.Arbitrary<unknown>>) => fc.oneof({weight: 4, arbitrary: fc.record(fields, {requiredKeys: []})}, fc.jsonValue()) as fc.Arbitrary<unknown>
const answer = (fields: Record<string, fc.Arbitrary<unknown>>) => fc.record({status: fc.constantFrom(200, 200, 200, 400, 500), body: json(fields), broken: fc.integer({min: 0, max: 9}).map(n => n === 0)})
const text = fc.oneof({weight: 5, arbitrary: some}, fc.constant(''), fc.jsonValue())
const tokens = answer({access_token: text, refresh_token: text, error: text, error_description: text})
const whoami = answer({user_id: fc.oneof({weight: 5, arbitrary: fc.constant('@me:matrix.example')}, fc.jsonValue()), device_id: fc.oneof({weight: 2, arbitrary: text}, fc.constant(''))})

fuzz('ends in a complete session or an error in words, and tells nobody else the code or the token', 250, fc.asyncProperty(
  tokens, whoami, fc.constantFrom('right', 'right', 'right', 'refused', 'someone else’s'), async (tokenAnswer, whoamiAnswer, kind) => {
    localStorage.clear()
    const calls: string[] = []
    const reply = ({status, body, broken}: {status: number; body: unknown; broken: boolean}) => new Response(broken ? '<html>' : JSON.stringify(body), {status})
    vi.stubGlobal('fetch', async (url: string) => {
      calls.push(url)
      return url === SERVER.registration_endpoint ? Response.json({client_id: 'achat'}) : url === SERVER.token_endpoint ? reply(tokenAnswer) : reply(whoamiAnswer)
    })
    try {
      const state = new URL(await beginOAuth(HOMESERVER, SERVER)).searchParams.get('state')!
      const saved = JSON.stringify(localStorage)
      const pending = localStorage.getItem('achat.oauth-pending')!
      const callback: OAuthCallback = kind === 'right' ? {state, code: 'c'} : kind === 'refused' ? {state, error: 'no'} : {state: 'another', code: 'c'}
      const result = await completeOAuth(callback).catch((error: Error) => error)
      if (result instanceof Error) {
        expect(result.message).not.toMatch(/undefined|null|\[object|Cannot|is not|JSON/)
        expect(result.message).not.toBe('')
      } else {
        expect(kind).toBe('right')
        expect(result.user_id).toMatch(/^@[^:]+:/)
        expect([result.access_token, result.device_id]).toEqual([expect.stringMatching(/./su), expect.stringMatching(/./su)])
        // What the servers said, or what stands in for it.
        const [token, who] = [tokenAnswer.body, whoamiAnswer.body] as Record<string, unknown>[]
        const text = (value: unknown) => (typeof value === 'string' && value ? value : null)
        expect([result.access_token, result.refresh_token, result.user_id]).toEqual([token.access_token, text(token.refresh_token), who.user_id])
        expect(result.device_id).toBe(text(who.device_id) ?? (JSON.parse(pending) as {deviceId: string}).deviceId)
      }
      if (kind === 'someone else’s') expect(JSON.stringify(localStorage)).toBe(saved)
      else expect(localStorage.length).toBe(0) // the code in it works once
      expect(calls.slice(1).every(url => url === SERVER.token_endpoint || url === `${HOMESERVER}/_matrix/client/v3/account/whoami`)).toBe(true)
    } finally {
      vi.unstubAllGlobals()
    }
  }))
