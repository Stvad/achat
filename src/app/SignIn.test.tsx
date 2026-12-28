import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, vi} from 'vitest'
import {SignIn, type PasswordSignIn} from './SignIn'

afterEach(() => vi.unstubAllGlobals())

/** Every server signs in with a password, and answers when it's let to. */
const setUp = async (servers: readonly string[] | null = null) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const waiting: (() => void)[] = []
  vi.stubGlobal('fetch', (url: string) => new Promise(resolve => waiting.push(() =>
    resolve(url.endsWith('/v3/login') ? Response.json({flows: [{type: 'm.login.password'}]}) : new Response('', {status: 404})))))
  const page = document.createElement('div')
  document.body.append(page)
  const root = createRoot(page)
  const signedIn: PasswordSignIn[] = []
  await act(async () => root.render(<SignIn servers={servers} onPassword={async details => void signedIn.push(details)} />))
  const field = (name: string) => [...page.querySelectorAll('label')].find(({textContent}) => textContent.startsWith(name))?.querySelector('input')
  return {
    field, signedIn,
    says: () => page.textContent,
    buttons: () => [...page.querySelectorAll('button')].map(({textContent}) => textContent),
    /** As a script does it, such as a password manager's, which read-only doesn't stop. */
    type: (name: string, text: string) => act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field(name), text)
      field(name)!.dispatchEvent(new Event('input', {bubbles: true}))
    }),
    press: (name?: string) => act(async () => [...page.querySelectorAll('button')].find(({textContent}) => !name || textContent === name)!.click()),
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
  await type('Server', 'mine.example')
  await press()
  await answer()
  await type('Password', 'secret')
  await type('Server', 'other.example')
  await press()
  await answer()
  expect(field('Password')!.value).toBe('')
  await end()
})

it('offers the servers it can reach, and nothing to type', async () => {
  const {field, buttons, signedIn, says, type, press, answer, end} = await setUp(['one.example', 'two.example'])
  expect([field('Server'), buttons()]).toEqual([undefined, ['Sign in with one.example', 'Sign in with two.example']])
  await press('Sign in with two.example')
  await answer()
  expect([says()!.includes('two.example'), buttons()]).toEqual([true, ['Sign in']])
  await type('Username', 'me')
  await type('Password', 'secret')
  await press()
  expect(signedIn).toEqual([{homeserver: 'https://two.example', user: 'me', password: 'secret'}])
  await end()
})

it('can be tried again when the server didn’t answer', async () => {
  const {buttons, says, press, end} = await setUp(['one.example'])
  vi.stubGlobal('fetch', async () => { throw new TypeError('Failed to fetch') })
  await press()
  expect([says()!.includes('Couldn’t reach a Matrix server at one.example.'), buttons()]).toEqual([true, ['Sign in with one.example']])
  await end()
})

it('looks up one server at a time', async () => {
  const {buttons, says, press, answer, end} = await setUp(['one.example', 'two.example'])
  await press('Sign in with one.example')
  expect(buttons()).toEqual(['One moment…', 'Sign in with two.example'])
  await press('Sign in with two.example')
  await answer()
  expect(says()).toContain('Your account on one.example')
  await end()
})
