import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import type {ChatApi, Person} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {PersonSearch} from './PersonSearch'

it('shows the answer to what was typed last, whichever comes back last', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  const answers = new Map<string, (people: Person[]) => void>()
  const chat = {
    people: {known: async () => [], met: async () => [], find: (text: string) => new Promise<Person[]>(resolve => answers.set(text, resolve))},
    joining: {addressIn: () => null},
  } as unknown as ChatApi
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><PersonSearch onPick={() => {}} /></AppProvider>))
  const type = (text: string) => act(async () => {
    const box = page.querySelector('input')!
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, text)
    box.dispatchEvent(new Event('input', {bubbles: true}))
    await vi.advanceTimersByTimeAsync(1000)
  })
  const answer = (text: string) => act(async () => answers.get(text)!([{id: `@${text}:x`, name: `${text} found`, me: false, picture: null}]))
  await type('ann')
  await type('bea')
  await answer('bea')
  await answer('ann')
  expect(page.textContent).toContain('bea found')
  expect(page.textContent).not.toContain('ann found')
  await act(async () => root.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
