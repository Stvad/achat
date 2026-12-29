import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {acceptedInvitationsFacet, backgroundFacet, settingsFacet, type Contributed} from '@/app/extensionPoints'
import type {WaitingInvitation} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {acceptInvitationsFeature} from './acceptInvitations'

let [page, root]: [HTMLElement, Root] = [null!, null!]
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.unstubAllGlobals()
})
const runtime = resolveFacetRuntimeSync(acceptInvitationsFeature)

it('accepts what’s from a server on the list, whatever the rest of the address says', () => {
  let accepts: (invitation: WaitingInvitation) => boolean = () => { throw new Error('Not asked') }
  let servers: readonly string[] | null = null
  const chat = standIn({invitations: {servers: () => servers, acceptWhere: given => { accepts = given; return () => {} }}})
  for (const {start} of runtime.read(backgroundFacet)) start(chat, {read: (facet: never) => runtime.read(facet)} as unknown as Contributed)
  const from = (server: string, bridged: WaitingInvitation['bridged'] = {isRequest: false}) => accepts({roomId: '!r:x', from: `@bot:${server}`, server, bridged})
  expect(from('bridge.example.org'), 'not known yet').toBe(false)
  servers = ['bridge.example.org']
  expect(['bridge.example.org', 'x.bridge.example.org', 'example.org', 'bridge.example.org:8448', ''].map(server => from(server))).toEqual([true, false, false, false, false])
  expect([from('bridge.example.org', {isRequest: true}), from('bridge.example.org', null)], 'a message request, and one of which the bridge says nothing').toEqual([false, false])
})

it('is out of reach for extensions', () => {
  expect(acceptedInvitationsFacet.openTo).toBe('none')
  expect([backgroundFacet, settingsFacet].flatMap(point => runtime.read(point as typeof settingsFacet).map(({fixed}) => fixed))).toEqual([true, true])
})

const open = async (servers: string[], addServer = vi.fn<(typed: string) => Promise<void>>(async () => {})) => {
  const removeServer = vi.fn<(server: string) => Promise<void>>(async () => {})
  const [{Component}] = runtime.read(settingsFacet)
  await act(async () => root.render(<AppProvider chat={standIn({invitations: {servers: () => servers, addServer, removeServer}})} runtime={runtime}><Component /></AppProvider>))
  const [input, form] = [page.querySelector('input')!, page.querySelector('form')!]
  const type = (text: string) => act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, text)
    input.dispatchEvent(new Event('input', {bubbles: true}))
  })
  const submit = () => act(async () => form.dispatchEvent(new Event('submit', {bubbles: true, cancelable: true})))
  return {input, type, submit, addServer, removeServer}
}

it('takes a server and empties the box, and says what adding one means', async () => {
  const {input, type, submit, addServer} = await open([])
  expect(page.textContent).toContain('can put you into conversations without asking')
  await submit()
  await type('bridge.example.org')
  await submit()
  expect([addServer.mock.calls, input.value]).toEqual([[['bridge.example.org']], ''])
})

it('keeps what was typed when that didn’t work, and says why', async () => {
  const {input, type, submit} = await open([], vi.fn(async () => { throw new Error('You’re offline.') }))
  await type('bridge.example.org')
  await submit()
  expect([input.value, page.querySelector('[role=alert]')?.textContent]).toEqual(['bridge.example.org', 'You’re offline.'])
})

it('takes a server off the list', async () => {
  const {removeServer} = await open(['one.example.org', 'two.example.org'])
  await act(async () => page.querySelector<HTMLElement>('[aria-label="Remove two.example.org"]')!.click())
  expect(removeServer).toHaveBeenCalledExactlyOnceWith('two.example.org')
})
