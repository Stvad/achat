import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, vi} from 'vitest'
import {SignIn, type PasswordSignIn} from './SignIn'

afterEach(() => vi.unstubAllGlobals())

/** Every server signs in with a password, and answers when it's let to. */
const setUp = async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const waiting: (() => void)[] = []
  vi.stubGlobal('fetch', (url: string) => new Promise(resolve => waiting.push(() =>
    resolve(url.endsWith('/v3/login') ? Response.json({flows: [{type: 'm.login.password'}]}) : new Response('', {status: 404})))))
  const page = document.createElement('div')
  document.body.append(page)
  const root = createRoot(page)
  const signedIn: PasswordSignIn[] = []
  await act(async () => root.render(<SignIn onPassword={async details => void signedIn.push(details)} />))
  const field = (name: string) => [...page.querySelectorAll('label')].find(({textContent}) => textContent.startsWith(name))?.querySelector('input')
  return {
    field, signedIn,
    /** As a script does it, such as a password manager's, which read-only doesn't stop. */
    type: (name: string, text: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(name), text)
      field(name)!.dispatchEvent(new Event('input', {bubbles: true}))
    }),
    press: () => act(async () => page.querySelector('button')!.click()),
    answer: () => act(async () => {
      while (waiting.length) {
        waiting.shift()!()
        await new Promise(resolve => setTimeout(resolve))
      }
    }),
    end: async () => {
      await act(async () => root.unmount())
      page.remove()
    },
  }
}

it('sends the password to the server that’s on the screen, also if the name changed while it was looked up', async () => {
  const {field, signedIn, type, press, answer, end} = await setUp()
  await type('Server', 'typo.example')
  await press()
  expect(field('Server')!.readOnly).toBe(true)
  await type('Server', 'mine.example')
  await answer()
  expect(field('Password')).toBeUndefined()
  await press()
  await answer()
  await type('Username', 'me')
  await type('Password', 'secret')
  await press()
  expect(signedIn).toEqual([{homeserver: 'https://mine.example', user: 'me', password: 'secret'}])
  await end()
})

it('forgets a password that was typed for another server', async () => {
  const {field, type, press, answer, end} = await setUp()
  await press()
  await answer()
  await type('Password', 'secret')
  await type('Server', 'other.example')
  await press()
  await answer()
  expect(field('Password')!.value).toBe('')
  await end()
})
