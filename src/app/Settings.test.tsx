import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import type {DeviceList, Person} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import type {Me} from '@/engine/recovery'
import {resolveAppRuntimeSync} from '@/facets/resolveAppRuntime.js'
import {features} from '@/features'
import {AppProvider} from './context'
import {createExtensions} from './extensions/running'
import {Settings} from './Settings'
import {signingKeys} from '@/engine/status.testing'

const speech = vi.hoisted(() => ({whyNot: Promise.withResolvers<null>(), downloaded: Promise.withResolvers<string>()}))
vi.mock('@/features/transcription/parakeet', () => ({
  openParakeet: () => {},
  whyNot: () => speech.whyNot.promise, downloaded: () => speech.downloaded.promise,
}))

const RECOVERY_IS_ON = 'Recovery is on.'
let page: HTMLElement
let root: Root
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  localStorage.clear()
  root = createRoot(page = document.body.appendChild(document.createElement('div')))
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

// A click goes to nobody when what was pressed isn't under the finger any more as it lifts.
it('stays as it is while someone presses “Sign out”, whatever becomes known meanwhile', async () => {
  const [status, devices, profile] = [Promise.withResolvers<object>(), Promise.withResolvers<DeviceList>(), Promise.withResolvers<void>()]
  const engineListeners = new Set<(event: object) => void>()
  const crashed = vi.spyOn(console, 'error')
  const chatListeners = new Set<() => void>()
  const changed = () => {
    version++
    chatListeners.forEach(listener => listener())
  }
  let [version, reminders, you] = [0, null as object[] | null, null as Person | null]
  let saving = {now: false, error: ''}
  const me = {
    engine: {onEvent: (listener: (event: object) => void) => (engineListeners.add(listener), () => engineListeners.delete(listener)), rpc: {encryption: {status: () => status.promise}}},
    session: {user_id: '@me:x', device_id: 'HERE'},
  } as unknown as Me
  const chat = standIn({
    subscribe: (listener: () => void) => (chatListeners.add(listener), () => chatListeners.delete(listener)), version: () => version,
    reading: {sharing: () => ({reading: true, typing: true})}, reminders: {list: () => reminders},
    verification: {asked: () => null, current: () => null}, ownExtensions: {list: () => undefined}, invitations: {servers: () => null},
    devices: {list: () => devices.promise, watch: () => () => {}},
    ownProfile: {current: () => you, saving: () => saving, load: () => profile.promise},
  })
  const encryption = {verification: 'verified', recovery: 'enabled', signing_keys: signingKeys(true), backup_unlocked: true, account_data_key: true}
  const runtime = resolveAppRuntimeSync(features, {overrides: new Map()})
  await act(async () => root.render(
    <AppProvider chat={chat} runtime={runtime} extensions={createExtensions({runtime, userId: '@me:x'})}><Settings me={me} onSignOut={() => {}} /></AppProvider>))

  expect(crashed, 'a section that needs more from `chat` than there is above').not.toHaveBeenCalled()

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
    await happen('click')
    expect(page.innerHTML).toBe(before) // nor has the browser acted on it yet
    await act(() => vi.advanceTimersByTimeAsync(0))
    for (const text of late) expect(page.innerHTML).toContain(text)
  }
  await pressWhile(() => {
    status.resolve(encryption)
    devices.resolve({hasKeys: true, page: null, devices: []})
    speech.whyNot.resolve(null)
    reminders = [{id: '1', at: 1}]
    you = {id: '@me:x', name: 'Me', picture: null, me: true}
    profile.resolve()
    changed()
  }, [RECOVERY_IS_ON, 'Your name', 'Your devices', '1 reminder', 'Voice messages as text'])
  await pressWhile(() => {
    engineListeners.forEach(listener => listener({type: 'encryption_status', status: {...encryption, account_data_key: false}}))
    speech.downloaded.resolve('all')
    saving = {now: true, error: ''}
    changed()
  }, ['Saving…', 'For reminders, this device needs your recovery key once.', 'Remove the download'])
  await pressWhile(() => engineListeners.forEach(listener => listener({type: 'encryption_status', status: {...encryption, backup_unlocked: false}})), ['This device isn’t connected to the backup of your messages.'])
  expect(page.textContent).not.toContain(RECOVERY_IS_ON)
})
