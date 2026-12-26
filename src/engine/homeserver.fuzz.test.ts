import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {discoverSignIn} from './homeserver'

// Any address can be typed, and what answers there may be no Matrix server at all.

const AUTH = {authorization_endpoint: 'https://auth.example/a', token_endpoint: 'https://auth.example/t', registration_endpoint: 'https://auth.example/r'}
const anything = fc.jsonValue()
const answer = (right: fc.Arbitrary<unknown>) => fc.record({
  status: fc.constantFrom(200, 200, 200, 404, 500),
  body: fc.oneof({weight: 4, arbitrary: right.map(value => JSON.stringify(value))}, fc.constant('<!doctype html>'), fc.constant(''), anything.map(value => JSON.stringify(value))),
})
const wellKnown = answer(fc.record({'m.homeserver': fc.oneof(fc.record({base_url: fc.oneof(fc.constant('https://real.example/'), fc.constant('http://insecure.example'), anything)}), anything)}))
const metadata = answer(fc.oneof(fc.constant(AUTH), fc.constant({...AUTH, token_endpoint: 'http://insecure.example'}), anything))
const login = answer(fc.record({flows: fc.oneof(fc.array(fc.oneof(fc.constant({type: 'm.login.password'}), fc.constant({type: 'm.login.sso'}), anything), {maxLength: 3}), anything)}))

fuzz('finds a way to sign in or says in words that there is none, and asks nobody unencrypted', 300, fc.asyncProperty(
  wellKnown, metadata, login, fc.boolean(), async (known, auth, flows, offline) => {
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url)
      if (offline) throw new TypeError('Failed to fetch')
      const {status, body} = url.includes('.well-known') ? known : url.endsWith('/auth_metadata') ? auth : flows
      return new Response(body, {status})
    })
    try {
      const found = await discoverSignIn(' example.org/ ').catch((error: Error) => error)
      if (found instanceof Error) expect(found.message).toMatch(/^(Couldn’t find a Matrix server at example\.org\/\.|This server has no sign-in method achat supports\.)$/)
      else expect(['https://real.example', 'https://example.org']).toContain(found.homeserver)
      expect(asked.every(url => url.startsWith('https://'))).toBe(true)
      // A server that works isn't lost to a broken file about where it is.
      if (!offline && auth.status === 200 && auth.body === JSON.stringify(AUTH)) expect(found).toMatchObject({kind: 'oauth'})
    } finally {
      vi.unstubAllGlobals()
    }
  }))
