import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {settingsFacet} from '@/app/extensionPoints'
import {typeInto} from '@/app/typing.testing'
import type {ChatApi} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {ownProfileFeature} from './ownProfile'

const runtime = resolveFacetRuntimeSync(ownProfileFeature)
const {Component} = runtime.read(settingsFacet)[0]!
let page: HTMLElement
let root: Root
let chat: ChatApi
let set: (now: {name?: string; picture?: string | null; saving?: {now: boolean; error: string}}) => Promise<void>
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
  let version = 0
  let [name, saving] = ['Alice', {now: false, error: ''}]
  let picture: string | null = null
  const listeners = new Set<() => void>()
  set = given => act(async () => {
    name = given.name ?? name
    if (given.picture !== undefined) picture = given.picture
    saving = given.saving ?? saving
    version++
    listeners.forEach(tell => tell())
  })
  chat = standIn({
    version: () => version, subscribe: listener => { listeners.add(listener); return () => void listeners.delete(listener) },
    pictures: {url: async () => 'data:,'},
    ownProfile: {current: () => ({id: '@alice:x', name, me: true, picture}), load: async () => {}, saving: () => saving, rename: vi.fn(async () => {}), setPicture: vi.fn(async () => {})},
  })
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.unstubAllGlobals()
})
const show = (isThere = true) => act(async () => root.render(<AppProvider chat={chat} runtime={runtime}>{isThere && <Component />}</AppProvider>))
const box = () => page.querySelector<HTMLInputElement>('.own-name input')!
const enter = () => act(async () => page.querySelector('form')!.requestSubmit())
const says = () => page.querySelector('[role=alert]')?.textContent ?? null

it('keeps a name that couldn’t be saved, and why, also for who has left Settings meanwhile, until it’s saved', async () => {
  await show()
  await act(async () => typeInto(box(), 'Alice again'))
  await enter()
  expect(chat.ownProfile.rename).toHaveBeenCalledExactlyOnceWith('Alice again')
  await set({saving: {now: true, error: ''}})
  expect(box().readOnly, 'while it’s on its way').toBe(true)
  await enter()
  expect(chat.ownProfile.rename).toHaveBeenCalledOnce()

  await show(false)
  await set({saving: {now: false, error: 'Names are closed today'}})
  await show()
  expect([says(), box().value, box().readOnly]).toEqual(['Names are closed today', 'Alice again', false])
  await enter()
  expect(chat.ownProfile.rename).toHaveBeenCalledTimes(2)
  await set({name: 'Alice again', saving: {now: false, error: ''}})
  expect([says(), box().value, page.querySelector('form button')]).toEqual([null, 'Alice again', null])
  await enter()
  expect(chat.ownProfile.rename, 'there’s nothing to save').toHaveBeenCalledTimes(2)
})

it('takes the picture away after a Yes', async () => {
  const confirm = vi.fn(() => false)
  vi.stubGlobal('confirm', confirm)
  const button = () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === 'Remove')
  await show()
  expect(button()).toBeUndefined()
  await set({picture: 'mxc://x/alice'})
  await act(async () => button()!.click())
  expect(confirm).toHaveBeenCalledOnce()
  expect(chat.ownProfile.setPicture).not.toHaveBeenCalled()
  confirm.mockReturnValue(true)
  await act(async () => button()!.click())
  expect(chat.ownProfile.setPicture).toHaveBeenCalledExactlyOnceWith(null)
})
