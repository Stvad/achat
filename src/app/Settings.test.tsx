import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {ChatApi, DeviceList} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import type {Me} from '@/engine/recovery'
import {resolveAppRuntimeSync} from '@/facets/resolveAppRuntime.js'
import {features} from '@/features'
import {AppProvider} from './context'
import {Settings} from './Settings'

const speech = vi.hoisted(() => ({whyNot: Promise.withResolvers<null>(), downloaded: Promise.withResolvers<string>()}))
vi.mock('@/features/transcription/parakeet', () => ({
  DOWNLOAD_MB: 405, openParakeet: () => {},
  whyNot: () => speech.whyNot.promise, downloaded: () => speech.downloaded.promise,
}))

let page: HTMLElement
let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  localStorage.clear()
  root = createRoot(page = document.body.appendChild(document.createElement('div')))
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.unstubAllGlobals()
})

// A click goes to nobody when what was pressed isn't under the finger any more as it lifts.
it('stays as it is while someone presses “Sign out”, whatever becomes known meanwhile', async () => {
  const [status, devices] = [Promise.withResolvers<object>(), Promise.withResolvers<DeviceList>()]
  const engineListeners = new Set<(event: object) => void>()
  let changed = () => {}
  let [version, reminders] = [0, null as object[] | null]
  const me = {
    engine: {onEvent: (listener: (event: object) => void) => (engineListeners.add(listener), () => engineListeners.delete(listener)), rpc: {encryption: {status: () => status.promise}}},
    session: {user_id: '@me:x', device_id: 'HERE'},
  } as unknown as Me
  const chat = {
    subscribe: (listener: () => void) => (changed = listener, () => {}), version: () => version,
    drafts: createDevice().reopen(), reading: {sharing: () => ({reading: true, typing: true})}, reminders: {list: () => reminders},
    verification: {current: () => null, stop: () => {}},
    devices: {list: () => devices.promise, watch: () => () => {}},
  } as unknown as ChatApi
  const encryption = {verification: 'verified', recovery: 'enabled', cross_signing_ready: true, backup_unlocked: true, account_data_key: true}
  const signOut = vi.fn()
  await act(async () => root.render(
    <AppProvider chat={chat} runtime={resolveAppRuntimeSync(features, {overrides: new Map()})}><Settings me={me} onSignOut={signOut} /></AppProvider>))

  const button = [...page.querySelectorAll('button')].find(({textContent}) => textContent === 'Sign out')!
  const happen = (type: string) => act(async () => void button.dispatchEvent(new Event(type, {bubbles: true})))
  /** Every one of these must be there only once the tap is over. */
  const pressWhile = async (learn: () => void, late: string[]) => {
    const before = page.innerHTML
    for (const text of late) expect(before).not.toContain(text)
    await happen('pointerdown')
    await act(async () => learn())
    expect(page.innerHTML).toBe(before)
    await happen('pointerup')
    expect(page.innerHTML).toBe(before)
    signOut.mockReset()
    await happen('click')
    expect(signOut).toHaveBeenCalledOnce()
    await vi.waitFor(async () => {
      await act(async () => { await new Promise(resolve => setTimeout(resolve)) })
      for (const text of late) expect(page.innerHTML).toContain(text)
    })
  }
  await pressWhile(() => {
    status.resolve(encryption)
    devices.resolve({hasKeys: true, page: null, devices: []})
    speech.whyNot.resolve(null)
    reminders = [{id: '1', at: 1}]
    version++
    changed()
  }, ['Recovery is on.', 'Your devices', '1 reminder', 'Voice messages as text'])
  await pressWhile(() => {
    engineListeners.forEach(listener => listener({type: 'encryption_status', status: {...encryption, account_data_key: false}}))
    speech.downloaded.resolve('all')
  }, ['For reminders, this device needs your recovery key once.', 'Remove the download'])
})
