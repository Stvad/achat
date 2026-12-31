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
let set: (now: {name?: string; saving?: {now: boolean; error: string}}) => Promise<void>
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
  let version = 0
  let [name, saving] = ['Alice', {now: false, error: ''}]
  const listeners = new Set<() => void>()
  set = given => act(async () => {
    name = given.name ?? name
    saving = given.saving ?? saving
    version++
    listeners.forEach(tell => tell())
  })
  chat = standIn({
    version: () => version, subscribe: listener => { listeners.add(listener); return () => void listeners.delete(listener) },
    ownProfile: {current: () => ({id: '@alice:x', name, me: true, picture: null}), load: async () => {}, saving: () => saving, rename: vi.fn(async () => {}), setPicture: vi.fn(async () => {})},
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
