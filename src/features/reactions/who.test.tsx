import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {messageExtrasFacet} from '@/app/extensionPoints'
import type {ChatApi, Message} from '@/chat/api'
import {createDevice} from '@/chat/drafts.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {reactionsFeature} from '.'

const inRoom = vi.fn(async () => [{id: '@a', name: 'Ada', me: true}, {id: '@b', name: 'Bea', me: false}])
const chat = {subscribe: () => () => {}, version: () => 0, threads: {here: null}, drafts: createDevice().reopen(), people: {inRoom}} as unknown as ChatApi
const message = {id: '1', roomId: '!r', reactions: [{key: '👏', count: 2, mine: true, by: ['@b', '@a']}, {key: '🎉', count: 1, mine: false, by: ['@gone']}]} as unknown as Message
const runtime = resolveFacetRuntimeSync(reactionsFeature)
const [{Component}] = runtime.read(messageExtrasFacet)

let page: HTMLElement
let root: Root
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={runtime}><Component message={message} /></AppProvider>))
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  inRoom.mockClear()
  vi.unstubAllGlobals()
})
const titles = () => [...page.querySelectorAll('button')].map(({title}) => title)
const comeNear = (pointerType: string) => act(async () => void page.querySelector('button')!.dispatchEvent(new PointerEvent('pointerover', {bubbles: true, pointerType})))

it('says who a reaction is from once a mouse is there', async () => {
  await comeNear('mouse')
  expect(titles()).toEqual(['Bea, You', '@gone'])
})

it('asks for nobody’s name before that, and leaves a finger to hold it', async () => {
  expect(inRoom).not.toHaveBeenCalled()
  await comeNear('touch')
  expect([inRoom.mock.calls.length, titles()]).toEqual([0, ['', '']])
})
