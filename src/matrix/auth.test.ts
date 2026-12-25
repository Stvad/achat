import {beforeEach, describe, expect, it} from 'vitest'
import {completeOAuth, parseOAuthCallback} from './auth'
import {loadSession, saveSession} from './session'

beforeEach(() => localStorage.clear())

describe('OAuth callback', () => {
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
})

describe('session storage', () => {
  it('round-trips, and treats damaged data as signed out', () => {
    const session = {homeserverUrl: 'https://x', userId: '@a:x', deviceId: 'D', accessToken: 't'}
    saveSession(session)
    expect(loadSession()).toEqual(session)
    localStorage.setItem('achat.session', '{"userId":"@a:x"}')
    expect(loadSession()).toBeNull()
    localStorage.setItem('achat.session', '{oops')
    expect(loadSession()).toBeNull()
  })
})
