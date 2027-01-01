import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, vi} from 'vitest'
import {Account} from '@/engine/account.testing'
import type {Engine} from '@/engine/engine'
import {confirmKeySaved, createRecoveryKey} from '@/engine/recovery'
import {mayInterrupt} from '../stayOpen'
import {typeInto} from '../typing.testing'
import {watchForKeys} from './keptFrom.testing'
import {RecoveryScreen} from './RecoveryScreen'
import {signingKeys} from '@/engine/status.testing'

type CoreEvent = Parameters<Parameters<Engine['onEvent']>[0]>[0]

const dropped = vi.hoisted(() => vi.fn<(what: string) => Promise<void>>(async () => {}))
vi.mock('../context', async original => ({...await original<object>(), useChat: () => ({reminders: {dropUnreadable: () => dropped('reminders')}, ownExtensions: {dropUnreadable: () => dropped('extensions')}}), useFacet: () => []}))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
  dropped.mockClear()
  localStorage.clear()
})

it('doesn’t offer to start over while a key is still being made, and lets nothing interrupt it', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const account = new Account()
  vi.stubGlobal('fetch', account.fetch)
  let answer = () => {}
  const {me} = account.device(call => (call === 'upload the identity answered' ? new Promise(resolve => { answer = resolve }) : Promise.resolve()))
  let tell: (event: CoreEvent) => void = () => {}
  const say = (verification: string) => tell({type: 'encryption_status', status: {verification, recovery: 'disabled', signing_keys: signingKeys(false)}} as CoreEvent)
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

it.each([
  ['a device without any keys', 'unverified', 'incomplete', false, 'use that'],
  ['one that only lacks the backup', 'verified', 'incomplete', true, 'has recovery on'],
  ['one whose account has keys that nobody has', 'unverified', 'disabled', false, 'Your keys aren’t here'],
])('tells %s what fits, and offers once to start over', async (_, verification, recovery, holdsKeys, advice) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const {me} = new Account().device()
  const status = async () => ({verification, recovery, signing_keys: signingKeys(holdsKeys), backup_unlocked: false})
  Object.assign(me, {engine: {onEvent: () => () => {}, rpc: {encryption: {status}}}})
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  await act(async () => root.render(<RecoveryScreen me={me} />))
  await act(async () => {})
  expect(page.textContent).toContain(advice)
  expect(page.textContent.includes('isn’t connected to the backup')).toBe(holdsKeys)
  expect(page.textContent.split('I can’t get my keys back')).toHaveLength(2)
  await act(async () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === 'I can’t get my keys back')!.click())
  expect(page.textContent).toContain('Start over with new keys')
  await act(async () => root.unmount())
})

it('offers once to start over when a new key failed because the backup was lost meanwhile', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const account = new Account()
  vi.stubGlobal('fetch', account.fetch)
  await account.setUpElsewhere()
  const {me} = account.device()
  const listeners: ((event: CoreEvent) => void)[] = []
  const say = (backup: boolean) => act(async () => listeners.forEach(tell => tell({type: 'encryption_status', status: {verification: 'verified', recovery: 'incomplete', signing_keys: signingKeys(true), backup_unlocked: backup}} as CoreEvent)))
  Object.assign(me.engine, {onEvent: (listener: (typeof listeners)[0]) => { listeners.push(listener); return () => {} }})
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  await act(async () => root.render(<RecoveryScreen me={me} />))
  await say(true)
  await act(async () => page.querySelector('button')!.click())
  await vi.waitFor(async () => {
    await act(async () => {})
    expect(page.textContent).toContain('Nothing was changed')
  })
  await say(false)
  expect(page.textContent).toContain('isn’t connected to the backup')
  expect(page.textContent).toContain('Nothing was changed')
  expect(page.textContent.split('I can’t get my keys back')).toHaveLength(2)
  await act(async () => root.unmount())
})

it.each([
  ['was never saved', 'Your recovery key isn’t saved yet', 'Make a new one'], ['can’t be found', 'Recovery is on', 'Make a new recovery key'],
])('makes another key when the last one %s, and gives up what it can’t open only once it’s saved', async (_, says, action) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const placesWith = watchForKeys()
  const account = new Account()
  vi.stubGlobal('fetch', account.fetch)
  const {me} = account.device()
  const lost = await createRecoveryKey(me)
  if (action === 'Make a new recovery key') await confirmKeySaved(me, lost)
  const status = await me.engine.rpc.encryption.status()
  Object.assign(me.engine, {onEvent: () => () => {}})
  Object.assign(me.engine.rpc.encryption, {status: async () => ({...status, recovery: 'enabled'})})
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  const press = (name: string) => act(async () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === name)!.click())
  const until = (text: string) => vi.waitFor(async () => {
    await act(async () => {})
    expect(page.textContent).toContain(text)
  })
  await act(async () => root.render(<RecoveryScreen me={me} />))
  await until(says)
  expect(page.textContent, 'this device can’t open the reminders').toContain('They still need the old key')
  await press(action)
  await until('Save your recovery key')
  const key = page.querySelector('.recovery-key')!.textContent.trim()
  expect([account.opens(key.replaceAll(' ', '')), account.opens(lost)]).toEqual([true, false])
  expect(placesWith(key)).toEqual([])
  await press('I saved it')
  await act(async () => typeInto(page.querySelector('input')!, key.slice(-4)))
  expect(dropped, 'they may still need the old key').not.toHaveBeenCalled()
  await press('Done')
  await until('You’re all set')
  expect(dropped.mock.calls.flat().toSorted()).toEqual(['extensions', 'reminders'])
  expect(placesWith(key)).toEqual([])
  await act(async () => root.unmount())
})

it('shows the new key after starting over, because the old ones are gone then', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const account = new Account()
  vi.stubGlobal('fetch', account.fetch)
  const old = await account.setUpElsewhere()
  const {me} = account.device()
  Object.assign(me.engine, {onEvent: () => () => {}})
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  const press = (name: string) => act(async () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === name)!.click())
  const until = (text: string) => vi.waitFor(async () => {
    await act(async () => {})
    expect(page.textContent).toContain(text)
  })
  await act(async () => root.render(<RecoveryScreen me={me} />))
  await until('I can’t get my keys back')
  await press('I can’t get my keys back')
  await press('Start over')
  await until('Your account’s password')
  await act(async () => typeInto(page.querySelector('input')!, 'right'))
  await press('Delete the old keys')
  await until('Save your recovery key')
  const key = page.querySelector('.recovery-key')!.textContent.trim()
  expect([account.opens(key.replaceAll(' ', '')), account.opens(old)]).toEqual([true, false])
  await act(async () => root.unmount())
})

it('calls off what waits for an approval when somebody goes back, and has the screen before it again', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const account = new Account()
  vi.stubGlobal('fetch', account.fetch)
  await account.setUpElsewhere()
  const {me} = account.device()
  const cancelIdentityReset = vi.fn(async () => null)
  Object.assign(me.engine, {onEvent: () => () => {}})
  Object.assign(me.engine.rpc.encryption, {cancelIdentityReset, resetIdentity: async () => ({step: 'approve', url: 'https://account.example/'}), continueIdentityReset: () => new Promise(() => {})})
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  const press = (name: string) => vi.waitFor(async () => {
    await act(async () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === name)!.click())
  })
  await act(async () => root.render(<RecoveryScreen me={me} />))
  await press('I can’t get my keys back')
  await press('Start over')
  await vi.waitFor(async () => {
    await act(async () => {})
    expect(page.textContent).toContain('approve this on its own page')
  })
  expect(cancelIdentityReset).not.toHaveBeenCalled()
  await press('Go back')
  expect(cancelIdentityReset).toHaveBeenCalledOnce()
  expect(page.textContent).toContain('I can’t get my keys back')
  await act(async () => root.unmount())
})

it('says why no recovery key was made, and makes one at the next try', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const account = new Account()
  vi.stubGlobal('fetch', async () => { throw new TypeError('no connection') })
  const {me} = account.device()
  Object.assign(me.engine, {onEvent: () => () => {}})
  Object.assign(me.engine.rpc.encryption, {status: async () => ({verification: 'unknown', recovery: 'disabled', signing_keys: signingKeys(false), backup_unlocked: false})})
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  const until = (check: () => void) => vi.waitFor(async () => {
    await act(async () => {})
    check()
  })
  const press = () => act(async () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === 'Make my recovery key')!.click())
  await act(async () => root.render(<RecoveryScreen me={me} />))
  await until(() => expect(page.textContent).toContain('Make my recovery key'))
  await press()
  await until(() => expect(page.querySelector('[role=alert]')?.textContent).toBeTruthy())
  expect(account.identity).toBeNull()
  vi.stubGlobal('fetch', account.fetch)
  await press()
  await until(() => expect(page.textContent).toContain('Save your recovery key'))
  await act(async () => root.unmount())
})
