import {afterEach, expect, it, vi} from 'vitest'
import {discoverSignIn} from './homeserver'

afterEach(() => vi.unstubAllGlobals())

it('finds the server even where every unknown address answers with a web page', async () => {
  vi.stubGlobal('fetch', async (url: string) =>
    (url.endsWith('/login') ? Response.json({flows: [null, {type: 'm.login.password'}]}) : new Response('<!doctype html>')))
  expect(await discoverSignIn('example.org')).toEqual({kind: 'password', homeserver: 'https://example.org'})
})
