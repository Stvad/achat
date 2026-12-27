import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, vi} from 'vitest'
import {Account} from '@/engine/account.testing'
import type {Engine} from '@/engine/engine'
import {mayInterrupt} from '../stayOpen'
import {RecoveryScreen} from './RecoveryScreen'

type CoreEvent = Parameters<Parameters<Engine['onEvent']>[0]>[0]

vi.mock('../context', async original => ({...await original<object>(), useChat: () => ({reminders: {dropUnreadable: async () => {}}, ownExtensions: {dropUnreadable: async () => {}}}), useFacet: () => []}))
afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

it('doesn’t offer to start over while a key is still being made, and lets nothing interrupt it', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const account = new Account()
  vi.stubGlobal('fetch', account.fetch)
  let answer = () => {}
  const {me} = account.device(call => (call === 'upload the identity answered' ? new Promise(resolve => { answer = resolve }) : Promise.resolve()))
  let tell: (event: CoreEvent) => void = () => {}
  const say = (verification: string) => tell({type: 'encryption_status', status: {verification, recovery: 'disabled', cross_signing_ready: false}} as CoreEvent)
  Object.assign(me.engine, {onEvent: (listener: typeof tell) => { tell = listener; return () => {} }})
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  await act(async () => root.render(<RecoveryScreen me={me} />))
  await act(async () => say('unknown'))
  expect(mayInterrupt()).toBe(true)
  await act(async () => page.querySelector('button')!.click())
  expect(mayInterrupt()).toBe(false)
  await vi.waitFor(() => expect(account.identity).not.toBeNull())
  await act(async () => say('unverified')) // the account has keys now, and the answer isn't here yet
  expect([...page.querySelectorAll('button')].map(({textContent}) => textContent)).toEqual(['One moment…'])
  await act(async () => answer())
  await vi.waitFor(async () => {
    await act(async () => {})
    expect(page.textContent).toContain('Save your recovery key')
  })
  expect(mayInterrupt(), 'the key can’t be shown again').toBe(false)
  await act(async () => root.unmount())
  expect(mayInterrupt()).toBe(true)
})
