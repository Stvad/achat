import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, vi} from 'vitest'
import type {Me} from '@/engine/recovery'
import {forgetUnsavedKey, noteUnsavedKey} from '@/engine/unsavedKey'
import {RecoveryBanner} from './RecoveryBanner'
import {recoveryHref} from './route'
import {signingKeys} from '@/engine/status.testing'

vi.mock('./context', async original => ({...await original<object>(), useFacet: () => []}))
afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

it('offers a recovery key to a new account, until it’s put off, and then only tells of one that isn’t saved', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const page = document.body.appendChild(document.createElement('div'))
  /** What it says when achat is started. */
  const start = async (status: object) => {
    const root = createRoot(page)
    const me = {session: {user_id: '@me:x'}, engine: {onEvent: () => () => {}, rpc: {encryption: {status: async () => status}}}} as unknown as Me
    await act(async () => root.render(<RecoveryBanner me={me} />))
    await act(async () => {})
    return {says: page.textContent, close: () => act(async () => root.unmount())}
  }
  const isNew = {verification: 'unknown', recovery: 'disabled', signing_keys: signingKeys(false), backup_unlocked: false}
  const first = await start(isNew)
  expect(first.says).toContain('If you lose this device, you lose your messages')
  const link = () => { const {textContent, href} = page.querySelector('a')!; return [textContent, new URL(href).hash] }
  expect(link()).toEqual(['Set it up', recoveryHref])
  await act(async () => page.querySelector('button')!.click())
  expect(page.textContent).toBe('')
  await first.close()
  const second = await start(isNew)
  expect(second.says).toBe('')
  await second.close()
  const isReady = {verification: 'verified', recovery: 'enabled', signing_keys: signingKeys(true), backup_unlocked: true}
  const third = await start(isReady)
  expect(third.says).toBe('')
  await act(async () => noteUnsavedKey('@me:x')) // on the screen for it, while this is there
  expect(page.textContent).toContain('Your recovery key isn’t saved yet')
  await act(async () => forgetUnsavedKey())
  expect(page.textContent).toBe('')
  await act(async () => noteUnsavedKey('@me:x'))
  await third.close()
  const fourth = await start(isReady)
  expect(fourth.says).toContain('Your recovery key isn’t saved yet')
  expect(link()).toEqual(['Save one', recoveryHref])
  await fourth.close()
  const locked = await start({verification: 'unverified', recovery: 'incomplete', signing_keys: signingKeys(false), backup_unlocked: false})
  await act(async () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === 'Enter recovery key')!.click())
  expect(link()).toEqual(['I can’t find it', recoveryHref])
  await locked.close()
})
