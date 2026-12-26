import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import type {ChatApi, Device, DeviceList} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {YourDevices} from './YourDevices'

const PAGE = 'https://account.test/'
const HERE: Device = {id: 'HERE', name: 'achat', lastSeen: 1, current: true, verified: true, canVerify: false, signOutPage: null}
const PHONE: Device = {id: 'PHONE', name: 'Phone', lastSeen: 1, current: false, verified: true, canVerify: false, signOutPage: null}
let root: Root
let page: HTMLElement
let list: () => Promise<DeviceList>
let changed: () => void

const show = (found: Pick<DeviceList, 'hasKeys' | 'page'>, devices = [HERE, PHONE]) => {
  list = async () => ({...found, devices})
  const chat = {verification: {current: () => null, stop: () => {}}, subscribe: () => () => {}, version: () => 0, devices: {list: () => list(), watch: (again: () => void) => { changed = again; return () => {} }}} as unknown as ChatApi
  return act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><YourDevices /></AppProvider>))
}
const links = () => [...page.querySelectorAll('a')].map(link => link.getAttribute('href'))

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

it.each([
  {hasKeys: false, page: PAGE, says: ['only copy', 'You can sign it out at once'], leadsTo: ['#/screen/recovery', PAGE]},
  {hasKeys: false, page: null, says: ['only copy', 'such as Element'], leadsTo: ['#/screen/recovery']},
  {hasKeys: null, page: PAGE, says: ['You can sign it out at once'], leadsTo: [PAGE]},
  {hasKeys: true, page: null, says: ['has no page', 'such as Element'], leadsTo: []},
  {hasKeys: true, page: PAGE, says: [], leadsTo: []},
])('always has a way for a lost phone, and warns while another device may hold the keys: %j', async ({says, leadsTo, ...found}) => {
  await show(found)
  for (const text of says) expect(page.textContent).toContain(text)
  expect(page.textContent!.includes('only copy')).toBe(found.hasKeys === false)
  expect(links()).toEqual(leadsTo)
})

it('offers nothing from an old list when the new one can’t be had', async () => {
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  await show({hasKeys: true, page: PAGE}, [HERE, {...PHONE, signOutPage: PAGE}])
  await act(async () => [...page.querySelectorAll('button')].find(button => button.textContent === 'Sign out')!.click())
  expect(links()).toEqual([PAGE])
  list = async () => { throw new Error('offline') }
  await act(async () => changed())
  expect(links()).toEqual([])
  expect(page.textContent).toContain('can’t be shown right now')
})
