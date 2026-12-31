import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {acceptedInvitationsFacet, backgroundFacet, settingsFacet, type Contributed} from '@/app/extensionPoints'
import type {BridgeBot, WaitingInvitation} from '@/chat/api'
import {SECOND_TAP_MS} from '@/app/settled'
import {startTapping} from '@/app/settled.testing'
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
  vi.useRealTimers()
  vi.restoreAllMocks()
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

const open = async (servers: string[], addServer = vi.fn<(typed: string) => Promise<void>>(async () => {}), removeServer = vi.fn<(server: string) => Promise<void>>(async () => {})) => {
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

it('takes a server off the list, and the second half of a double tap isn’t for the one that comes under the finger', async () => {
  const {pass, tap} = startTapping()
  const {removeServer} = await open(['one.example.org', 'two.example.org'])
  const button = (server: string) => page.querySelector(`[aria-label="Remove ${server}"]`)!
  await pass(SECOND_TAP_MS)
  await tap(button('one.example.org'))
  expect(removeServer).toHaveBeenCalledExactlyOnceWith('one.example.org')
  await open(['two.example.org'], undefined, removeServer)
  await tap(button('two.example.org'))
  expect(removeServer).toHaveBeenCalledOnce()
  await pass(SECOND_TAP_MS)
  await tap(button('two.example.org'))
  expect(removeServer).toHaveBeenLastCalledWith('two.example.org')
})

describe('the bots of one’s own bridges', () => {
  const bot = (over: Partial<BridgeBot> = {}): BridgeBot => ({id: '@bot:bridge.example.org', server: 'bridge.example.org', chats: 3, state: 'new', ...over})
  const show = async (bots: readonly BridgeBot[] | null, servers = ['bridge.example.org']) => {
    const [confirm, forget] = [vi.fn<(id: string) => Promise<void>>(async () => {}), vi.fn<(id: string) => Promise<void>>(async () => {})]
    const [{Component}] = runtime.read(settingsFacet)
    await act(async () => root.render(<AppProvider chat={standIn({invitations: {servers: () => servers}, bridgeBots: {list: () => bots, confirm, forget}})} runtime={runtime}><Component /></AppProvider>))
    return {confirm, forget, button: (label: string) => page.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)}
  }

  it('confirms one only when somebody presses the button, and can take that back', async () => {
    const {pass, tap} = startTapping()
    const {confirm, button} = await show([bot()])
    expect(page.textContent).toContain('come without their text')
    expect(confirm).not.toHaveBeenCalled()
    await pass(SECOND_TAP_MS)
    await tap(button('@bot:bridge.example.org is my bridge’s bot')!)
    expect(confirm).toHaveBeenCalledExactlyOnceWith('@bot:bridge.example.org')
    const {forget, button: next} = await show([bot({state: 'confirmed'})])
    await pass(SECOND_TAP_MS)
    await tap(next('Don’t trust @bot:bridge.example.org any more')!)
    expect(forget).toHaveBeenCalledExactlyOnceWith('@bot:bridge.example.org')
  })

  it('warns of one with another key, and shows nothing without a server or a bot', async () => {
    await show([bot({state: 'changed'})])
    expect(page.textContent).toContain('If you haven’t, don’t confirm it.')
    for (const [bots, servers] of [[[bot()], []], [[], undefined], [null, undefined]] as const) {
      await show(bots, servers as string[] | undefined)
      expect(page.querySelector('[aria-label="Bots of your bridges"]')).toBeNull()
    }
  })
})
