import {afterEach, expect, it, vi} from 'vitest'
import {discoverSignIn} from './homeserver'

afterEach(() => vi.unstubAllGlobals())

it('finds the server even where every unknown address answers with a web page', async () => {
  vi.stubGlobal('fetch', async (url: string) =>
    (url.endsWith('/login') ? Response.json({flows: [null, {type: 'm.login.password'}]}) : new Response('<!doctype html>')))
  expect(await discoverSignIn('example.org')).toEqual({kind: 'password', homeserver: 'https://example.org'})
})

it.each(['http://example.org', 'HTTPS://example.org/', ' https://example.org// '])('finds the server when its address is typed as “%s”', async typed => {
  vi.stubGlobal('fetch', async (url: string) => (url === 'https://example.org/_matrix/client/v3/login' ? Response.json({flows: [{type: 'm.login.password'}]}) : new Response('', {status: 404})))
  expect(await discoverSignIn(typed)).toEqual({kind: 'password', homeserver: 'https://example.org'})
})

it.each([['is down', async () => new Response('', {status: 503})], ['can’t be reached', async () => { throw new TypeError('Failed to fetch') }]])(
  'doesn’t ask for a password while the part that says how to sign in %s', async (_, fails) => {
    vi.stubGlobal('fetch', async (url: string) =>
      (url.endsWith('/auth_metadata') ? fails() : url.endsWith('/login') ? Response.json({flows: [{type: 'm.login.password'}]}) : new Response('', {status: 404})))
    await expect(discoverSignIn('example.org')).rejects.toThrow('Couldn’t reach a Matrix server at example.org.')
  })
