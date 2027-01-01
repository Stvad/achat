import {act, type ReactNode} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import type {Comparison, Device, DeviceList} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {noteUnfinished} from './unfinished'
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
  expect([...page.querySelectorAll('button')].filter(({textContent}) => textContent === 'Sign out'), 'without a page to lead to').toEqual([])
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

it('says what gets lost before it leads to the server’s page, and looks again once somebody comes back from there', async () => {
  const press = (words: string) => act(async () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === words)!.click())
  await show({hasKeys: true, page: PAGE}, [HERE, {...PHONE, signOutPage: `${PAGE}?device_id=PHONE`}])
  expect(links()).toEqual([])
  await press('Sign out')
  expect(page.textContent).toContain('Messages that only it can read will be lost.')
  expect(links()).toEqual([`${PAGE}?device_id=PHONE`])
  list = async () => ({hasKeys: true, page: PAGE, devices: [HERE]})
  await act(async () => void document.dispatchEvent(new Event('visibilitychange')))
  expect([...page.querySelectorAll('.devices b')].map(({textContent}) => textContent)).toEqual(['achat'])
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

afterEach(() => ['NEW', 'PHONE'].forEach(id => noteUnfinished(id, false)))
const [MATCHED, WAITING]: Comparison[] = [{step: 'matched', isSlow: false}, {step: 'waiting', asked: true}]
it.each<[string, Comparison[], boolean]>([
  ['at the last moment', [MATCHED], true],
  ['after it was started again', [MATCHED, WAITING], true],
  ['before the emoji were confirmed', [WAITING, {step: 'compare', emoji: [], numbers: [1]}], false],
  ['once it’s done', [MATCHED, {step: 'done'}], false],
])('says in its row that a device may count as verified, if the comparison was left %s', async (_, steps, remains) => {
  vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(() => {})
  const listeners = new Set<() => void>()
  let version = 0
  let now = steps[0]
  let isOffline = false
  const NEW = {...PHONE, id: 'NEW', name: 'New', verified: false, canVerify: true}
  const devices = [HERE, PHONE, NEW]
  const read = vi.fn(async () => {
    if (isOffline) throw new Error('offline')
    return {hasKeys: true, page: null, devices}
  })
  const chat = standIn({
    version: () => version, subscribe: listener => { listeners.add(listener); return () => void listeners.delete(listener) },
    verification: {current: () => now, asked: () => null, start: async () => {}, stop: () => {}, match: async () => {}, differ: async () => {}},
    devices: {list: read, watch: again => { changed = again; return () => {} }},
  })
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><YourDevices /></AppProvider>))
  await act(async () => page.querySelector<HTMLElement>('[aria-label="Verify New"]')!.click())
  const tell = (next: Comparison) => act(async () => { now = next; version++; listeners.forEach(hear => hear()) })
  const leave = () => act(async () => void page.querySelector('dialog')!.dispatchEvent(new Event('close'))) // however it's closed
  for (const next of steps) await tell(next)
  read.mockClear()
  await leave()
  const noted = () => [...page.querySelectorAll('.devices > li')].flatMap(row => (row.textContent!.includes('The last comparison with it didn’t finish.') ? [row.querySelector('b')!.textContent] : []))
  expect(noted()).toEqual(remains ? ['New'] : [])
  if (!remains) return
  expect(read, 'it may be verified by now').toHaveBeenCalled()
  expect(page.textContent).toContain('sign it out there, or with another app')
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  isOffline = true
  await act(async () => changed())
  isOffline = false
  await act(async () => changed())
  expect(noted(), 'it comes back with the list').toEqual(['New'])
  const draw = (what: ReactNode) => act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}>{what}</AppProvider>))
  await draw(null)
  await draw(<YourDevices />)
  expect(noted(), 'also after leaving Settings').toEqual(['New'])
  const again = async (...next: Comparison[]) => {
    await act(async () => page.querySelector<HTMLElement>('[aria-label="Verify New"]')!.click())
    for (const one of next) await tell(one)
    await leave()
  }
  await again(WAITING)
  expect(noted(), 'the one before may still have worked').toEqual(['New'])
  await again(MATCHED, {step: 'done'})
  expect(noted()).toEqual([])
})

it('also says so if Settings was left with the comparison still open', async () => {
  vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(() => {})
  const NEW = {...PHONE, id: 'NEW', name: 'New', verified: false, canVerify: true}
  const chat = standIn({
    verification: {current: () => MATCHED, asked: () => null, start: async () => {}, stop: () => {}, match: async () => {}, differ: async () => {}},
    devices: {list: async () => ({hasKeys: true, page: null, devices: [HERE, NEW]}), watch: () => () => {}},
  })
  const draw = (what: ReactNode) => act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}>{what}</AppProvider>))
  await draw(<YourDevices />)
  await act(async () => page.querySelector<HTMLElement>('[aria-label="Verify New"]')!.click())
  expect(page.textContent, 'not while it goes on').not.toContain('didn’t finish.')
  await draw(null)
  await draw(<YourDevices />)
  expect(page.textContent).toContain('The last comparison with it didn’t finish.')
})

it('compares with exactly the device that was picked, and calls it off however that’s left', async () => {
  vi.spyOn(HTMLDialogElement.prototype, 'showModal').mockImplementation(() => {})
  const [start, stop] = [vi.fn(async () => {}), vi.fn()]
  const unverified = {...PHONE, verified: false, canVerify: true}
  let now: Comparison = WAITING
  const chat = standIn({
    verification: {current: () => now, asked: () => null, start, stop, match: async () => {}, differ: async () => {}},
    devices: {list: async () => ({hasKeys: true, page: null, devices: [HERE, unverified, {...unverified, id: 'NEW', name: 'New'}, {...PHONE, id: 'TV', name: 'TV', verified: null}]}), watch: () => () => {}},
  })
  const draw = () => act(async () => root.render(<AppProvider chat={{...chat}} runtime={resolveFacetRuntimeSync([])}><YourDevices /></AppProvider>))
  await draw()
  expect([...page.querySelectorAll('.devices > li')].filter(row => row.textContent!.includes('Not verified')).map(row => row.querySelector('b')!.textContent)).toEqual(['Phone', 'New'])
  await act(async () => page.querySelector<HTMLElement>('[aria-label="Verify New"]')!.click())
  expect([start.mock.calls, stop.mock.calls]).toEqual([[['NEW']], []])
  const sheet = page.querySelector('dialog')!
  expect(sheet.textContent).toContain('Waiting for “New”')
  expect(sheet.textContent).toContain('If it’s not a device that you have with you, cancel this and sign it out.')
  now = {step: 'ended', why: 'failed'}
  await draw()
  expect(sheet.textContent, 'it may be, by now').toContain('can still count as verified')
  stop.mockClear() // for what was drawn anew
  await act(async () => void sheet.dispatchEvent(new Event('close')))
  expect(stop).toHaveBeenCalledOnce()
})
