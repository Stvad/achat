import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, vi} from 'vitest'
import {SignIn} from './SignIn'

afterEach(() => vi.unstubAllGlobals())

it('keeps the server’s name as it is while it’s looked up, because the password goes to what was found', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  let answer = () => {}
  vi.stubGlobal('fetch', (url: string) => new Promise(resolve => {
    answer = () => resolve(url.endsWith('/v3/login') ? Response.json({flows: [{type: 'm.login.password'}]}) : new Response('', {status: 404}))
  }))
  const page = document.createElement('div')
  document.body.append(page)
  const root = createRoot(page)
  await act(async () => root.render(<SignIn onPassword={async () => {}} />))
  const server = page.querySelector('input')!
  expect(server.readOnly).toBe(false)
  await act(async () => page.querySelector('button')!.click())
  while (!page.querySelector('[type=password]')) {
    expect(server.readOnly).toBe(true)
    await act(async () => answer())
  }
  expect(server.readOnly).toBe(false)
  await act(async () => root.unmount())
  page.remove()
})
