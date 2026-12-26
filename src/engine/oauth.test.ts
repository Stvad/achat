import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {beginOAuth, completeOAuth, parseOAuthCallback} from './oauth'

beforeEach(() => localStorage.clear())
afterEach(() => vi.unstubAllGlobals())

it('reads a code, an error, or nothing from the fragment', () => {
  expect(parseOAuthCallback('#state=s&code=c')).toEqual({state: 's', code: 'c'})
  expect(parseOAuthCallback('#state=s&error=access_denied')).toEqual({state: 's', error: 'access_denied'})
  expect(parseOAuthCallback('#/room/!abc')).toBeNull()
  expect(parseOAuthCallback('')).toBeNull()
})

it('rejects a callback this browser did not start, and keeps the real one pending', async () => {
  localStorage.setItem('achat.oauth-pending', JSON.stringify({state: 'mine'}))
  await expect(completeOAuth({state: 'someone-else', code: 'c'})).rejects.toThrow('expired')
  expect(localStorage.getItem('achat.oauth-pending')).not.toBeNull()
})

it('signs in with a code that only this browser can redeem', async () => {
  const requests: Record<string, string> = {}
  const answers: Record<string, object> = {
    'https://auth.example/register': {client_id: 'client'},
    'https://auth.example/token': {access_token: 'access', refresh_token: 'refresh'},
    'https://hs.example/_matrix/client/v3/account/whoami': {user_id: '@me:example.org', device_id: 'DEVICE'},
  }
  vi.stubGlobal('fetch', async (url: string, init?: RequestInit) => {
    requests[url] = String(init?.body ?? new Headers(init?.headers).get('Authorization'))
    return Response.json(answers[url])
  })
  const page = new URL(await beginOAuth('https://hs.example', {
    authorization_endpoint: 'https://auth.example/authorize', token_endpoint: 'https://auth.example/token', registration_endpoint: 'https://auth.example/register',
  }))
  const asked = Object.fromEntries(page.searchParams)
  expect(page.origin + page.pathname).toBe('https://auth.example/authorize')
  expect(asked).toMatchObject({client_id: 'client', response_type: 'code', code_challenge_method: 'S256'})

  const session = await completeOAuth({state: asked.state, code: 'one-time'})
  const redeemed = Object.fromEntries(new URLSearchParams(requests['https://auth.example/token']))
  const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(redeemed.code_verifier)))
  expect(redeemed.code_verifier.length).toBeGreaterThanOrEqual(43)
  expect(asked.code_challenge).toBe(btoa(String.fromCharCode(...hash)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', ''))
  expect(redeemed).toMatchObject({grant_type: 'authorization_code', code: 'one-time', client_id: 'client', redirect_uri: asked.redirect_uri})
  expect(requests['https://hs.example/_matrix/client/v3/account/whoami']).toBe('Bearer access')
  expect(session).toMatchObject({homeserver: 'https://hs.example', user_id: '@me:example.org', device_id: 'DEVICE', access_token: 'access', refresh_token: 'refresh', client_id: 'client'})

  await expect(completeOAuth({state: asked.state, code: 'one-time'})).rejects.toThrow('expired')
})

it('fails in words when the server doesn’t say who signed in, instead of making someone up', async () => {
  const signIn = async (who: object, token: object = {access_token: 'access'}) => {
    localStorage.setItem('achat.oauth-pending', JSON.stringify({state: 's', homeserver: 'https://hs.example', tokenEndpoint: 'https://auth.example/token', clientId: 'c', deviceId: 'MINE', verifier: 'v'}))
    vi.stubGlobal('fetch', async (url: string) => Response.json(url.endsWith('/token') ? token : who))
    return completeOAuth({state: 's', code: 'c'})
  }
  await expect(signIn({})).rejects.toThrow('didn’t say who you are')
  await expect(signIn({user_id: ' '})).rejects.toThrow('didn’t say who you are')
  await expect(signIn({}, [])).rejects.toThrow('sent no token')
  expect(await signIn({user_id: '@me:example.org', device_id: null})).toMatchObject({user_id: '@me:example.org', device_id: 'MINE'})
})
