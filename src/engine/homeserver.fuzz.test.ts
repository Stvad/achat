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

/** As people type or paste it. */
const typed = fc.tuple(fc.constantFrom('', ' ', '\t'), fc.constantFrom('', 'https://', 'http://', 'HTTPS://'), fc.constantFrom('example.org', 'Example.org'), fc.constantFrom('', '/', '// ', ' ')).map(all => all.join(''))

fuzz('finds a way to sign in or says in words that there is none, and asks nobody unencrypted', 300, fc.asyncProperty(
  typed, wellKnown, metadata, login, fc.integer({min: 0, max: 7}).map(n => n === 0), async (address, known, auth, flows, offline) => {
    const asked: string[] = []
    vi.stubGlobal('fetch', async (url: string) => {
      asked.push(url)
      if (offline) throw new TypeError('Failed to fetch')
      const {status, body} = url.includes('.well-known') ? known : url.endsWith('/auth_metadata') ? auth : flows
      return new Response(body, {status})
    })
    try {
      const found = await discoverSignIn(address).catch((error: Error) => error)
      if (found instanceof Error) expect([`Couldn’t reach a Matrix server at ${address.trim()}.`, 'This server has no sign-in method achat supports.']).toContain(found.message)
      else {
        expect(['https://real.example', 'https://example.org']).toContain(found.homeserver.toLowerCase())
        // Only what the server says, not a page about an error.
        const {status, body} = found.kind === 'oauth' ? auth : flows
        expect([status, body]).toEqual([200, expect.stringContaining(found.kind === 'oauth' ? AUTH.token_endpoint : 'm.login.password')])
        if (found.kind === 'oauth') expect(found.server).toEqual(AUTH)
      }
      expect(asked.filter(url => !/^https:\/\/(example\.org|real\.example)\//i.test(url))).toEqual([])
      // A server that works isn't lost to a broken file about where it is.
      if (!offline && auth.status === 200 && auth.body === JSON.stringify(AUTH)) expect(found).toMatchObject({kind: 'oauth'})
    } finally {
      vi.unstubAllGlobals()
    }
  }))
