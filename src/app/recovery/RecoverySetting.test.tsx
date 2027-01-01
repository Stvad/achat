import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, vi} from 'vitest'
import type {Me} from '@/engine/recovery'
import {noteUnsavedKey} from '@/engine/unsavedKey'
import {recoveryHref} from '../route'
import {RecoverySetting} from './RecoverySetting'
import {signingKeys} from '@/engine/status.testing'

afterEach(() => {
  vi.unstubAllGlobals()
  localStorage.clear()
})

const READY = {verification: 'verified', recovery: 'enabled', signing_keys: signingKeys(true), backup_unlocked: true, account_data_key: true}
it.each([
  ['a new account', {verification: 'unknown', recovery: 'disabled', signing_keys: signingKeys(false)}, false, 'Recovery is off.', 'Set up'],
  ['a key that isn’t saved', READY, true, 'Your recovery key isn’t saved yet.', 'Fix'],
  ['one that is', READY, false, 'Recovery is on.', 'Manage'],
])('says how it is with %s, and leads on', async (_, status, isUnsaved, says, action) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  if (isUnsaved) noteUnsavedKey('@me:x')
  const me = {session: {user_id: '@me:x'}, engine: {onEvent: () => () => {}, rpc: {encryption: {status: async () => status}}}} as unknown as Me
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  await act(async () => root.render(<RecoverySetting me={me} />))
  expect([...page.querySelectorAll('p')].map(({textContent}) => textContent)).toEqual([says])
  const link = page.querySelector('a')!
  expect([link.textContent, link.getAttribute('href')]).toEqual([action, recoveryHref])
  await act(async () => root.unmount())
})
