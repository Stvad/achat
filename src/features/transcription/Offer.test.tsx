import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import * as device from './device'
import {Offer} from './Offer'
import {forgetTranscriptions} from './useTranscription'

const model = vi.hoisted(() => ({stored: 'nothing', prepare: async (): Promise<boolean> => true}))
vi.mock('./parakeet', () => ({
  DOWNLOAD_MB: 405,
  downloaded: async () => model.stored,
  openParakeet: async () => ({prepare: () => model.prepare(), transcribe: async () => '', dispose: () => {}}),
  removeDecodedSound: async () => {},
}))

let page: HTMLElement
let root: Root
const accepted = vi.fn()
const show = () => act(async () => root.render(
  <AppProvider chat={standIn()} runtime={resolveFacetRuntimeSync([])}><Offer onAccepted={accepted} /></AppProvider>))
const press = (name: string) => act(async () => [...page.querySelectorAll('button')].find(button => button.textContent === name)!.click())

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  accepted.mockClear()
  model.stored = 'nothing'
  root = createRoot(page = document.body.appendChild(document.createElement('div')))
})
afterEach(async () => {
  await act(async () => root.unmount())
  await forgetTranscriptions()
  vi.unstubAllGlobals()
})

it('leaves automatic off when the download fails, says why, and can be tried again', async () => {
  model.prepare = async () => { throw new Error('No connection.') }
  await show()
  await press('Add automatically')
  expect(page.textContent).toContain('No connection.')
  expect([device.current().automatic, accepted.mock.calls.length]).toEqual([false, 0])
  model.prepare = async () => true
  await press('Add automatically')
  expect([device.current().automatic, accepted.mock.calls.length]).toEqual([true, 1])
})

it('covers what’s sent during the download, but nothing from before the answer', async () => {
  vi.useFakeTimers({now: 5000, toFake: ['Date']})
  let finish = () => {}
  model.prepare = () => new Promise(resolve => { finish = () => resolve(true) })
  await show()
  await press('Add automatically')
  expect(page.querySelectorAll('button')).toHaveLength(0)
  vi.setSystemTime(9000)
  await act(async () => finish())
  expect(device.automaticSince()).toBe(5000)
  vi.useRealTimers()
})

it('goes on with that message and the next ones also if its room was left during the download', async () => {
  let finish = () => {}
  model.prepare = () => new Promise(resolve => { finish = () => resolve(true) })
  await show()
  await press('Add automatically')
  await act(async () => root.render(null))
  await act(async () => finish())
  expect([device.current().automatic, accepted.mock.calls.length]).toEqual([true, 1])
})

it('stays off when someone signs out during the download', async () => {
  let fail = () => {}
  model.prepare = () => new Promise((_, reject) => { fail = () => reject(new Error('Disposed.')) })
  await show()
  await press('Add automatically')
  await act(async () => {
    const forgotten = forgetTranscriptions()
    fail()
    await forgotten
  })
  expect([device.current().automatic, accepted.mock.calls.length]).toEqual([false, 0])
})

it.each([['nothing', true], ['part', true], ['all', false]])('with %s of the model here, mentions the download: %s', async (stored, mentioned) => {
  model.stored = stored
  await show()
  expect(page.textContent?.includes('405 MB')).toBe(mentioned)
})
