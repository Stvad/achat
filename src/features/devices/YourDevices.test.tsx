import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import type {Device, DeviceList} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {YourDevices} from './YourDevices'

const PAGE = 'https://account.test/'
const HERE: Device = {id: 'HERE', name: 'achat', lastSeen: 1, current: true, verified: true, canVerify: false, signOutPage: null}
const PHONE: Device = {id: 'PHONE', name: 'Phone', lastSeen: 1, current: false, verified: true, canVerify: false, signOutPage: null}
let root: Root
let page: HTMLElement
let list: () => Promise<DeviceList>
let changed: () => void
let asked: {id: string; canVerify: boolean} | null

const show = (found: Pick<DeviceList, 'hasKeys' | 'page'>, devices = [HERE, PHONE]) => {
  list = async () => ({...found, devices})
  const chat = standIn({verification: {current: () => null, stop: () => {}, asked: () => asked}, devices: {list: () => list(), watch: (again: () => void) => { changed = again; return () => {} }}})
  return act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><YourDevices /></AppProvider>))
}
const links = () => [...page.querySelectorAll('a')].map(link => link.getAttribute('href'))

beforeEach(() => {
  asked = null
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

const verifiable = () => [...page.querySelectorAll('[aria-label^="Verify"]')].map(button => button.getAttribute('aria-label'))
it('offers to verify a device again only while one asks, because its keys may never have come', async () => {
  const devices = [HERE, {...PHONE, canVerify: true}, {...PHONE, id: 'OLD', name: 'Old', canVerify: false}]
  await show({hasKeys: true, page: null}, devices)
  expect(verifiable()).toEqual([])
  asked = {id: 'theirs', canVerify: true}
  await show({hasKeys: true, page: null}, devices)
  expect(verifiable()).toEqual(['Verify Phone again'])
})

it('takes it to be the one that isn’t verified yet, unless told otherwise', async () => {
  asked = {id: 'theirs', canVerify: true}
  await show({hasKeys: true, page: null}, [HERE, {...PHONE, canVerify: true}, {...PHONE, id: 'NEW', name: 'New', verified: false, canVerify: true}])
  expect(verifiable()).toEqual(['Verify New'])
  await act(async () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === 'It’s one that’s verified already')!.click())
  expect(verifiable()).toEqual(['Verify Phone again', 'Verify New'])
})

it('offers it only from a list that was read since that device asked, and asks anew for the next one', async () => {
  const devices = [HERE, {...PHONE, canVerify: true}]
  const fresh = {...PHONE, id: 'NEW', name: 'New', verified: false, canVerify: true}
  const listeners = new Set<() => void>()
  let version = 0
  let answer: (list: DeviceList) => void = () => {}
  const chat = standIn({
    version: () => version, subscribe: listener => { listeners.add(listener); return () => void listeners.delete(listener) },
    verification: {current: () => null, stop: () => {}, asked: () => asked}, devices: {list: () => new Promise(resolve => { answer = resolve }), watch: () => () => {}},
  })
  const arrive = (all: Device[]) => act(async () => answer({hasKeys: true, page: null, devices: all}))
  const ask = (id: string) => act(async () => { asked = {id, canVerify: true}; version++; listeners.forEach(tell => tell()) })
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><YourDevices /></AppProvider>))
  await arrive(devices)
  await ask('first')
  expect(verifiable(), 'it may not be on this list').toEqual([])
  await arrive([...devices, fresh])
  expect(verifiable()).toEqual(['Verify New'])
  await act(async () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === 'It’s one that’s verified already')!.click())
  expect(verifiable()).toEqual(['Verify Phone again', 'Verify New'])
  await ask('second')
  await arrive([...devices, fresh])
  expect(verifiable()).toEqual(['Verify New'])
})
