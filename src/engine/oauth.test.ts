import {beforeEach, expect, it} from 'vitest'
import {completeOAuth, parseOAuthCallback} from './oauth'

beforeEach(() => localStorage.clear())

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
