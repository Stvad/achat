import fc from 'fast-check'
import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {expect, vi} from 'vitest'
import type {ChatApi} from '@/chat/api'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {fuzz} from '@/fuzz.testing'
import {Composer} from './Composer'
import {AppProvider} from './context'
import {composerSuggestersFacet} from './extensionPoints'

// Names that turn into something else while somebody writes, such as :tada:. The browser is as slow with that as the case wants.

const SHORT = [':a:', '1'], LONG = [':b:', 'BBBBBB']
const suggesters = [SHORT, LONG].map(([name, text]) =>
  composerSuggestersFacet.of({id: name, trigger: new RegExp(`${name}$`), suggest: async () => [{id: name, label: name, text, atOnce: true}]}))
const words = fc.array(fc.constantFrom(SHORT[0], LONG[0], 'c', ''), {maxLength: 7})
/** After how many of the next letters the browser gets to what waits. */
const pauses = fc.array(fc.nat(6), {maxLength: 12})

fuzz('replaces each name that was written, however fast', 60, fc.asyncProperty(words, pauses, async (written, pausesLeft) => {
  const waits = [...pausesLeft]
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers({toFake: ['setTimeout']})
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  const chat = {subscribe: () => () => {}, version: () => 0, threads: {here: null}} as unknown as ChatApi
  try {
    await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync(suggesters)}><Composer roomId="a" /></AppProvider>))
    const box = page.querySelector('textarea')!
    box.focus()
    const catchUp = () => act(async () => void vi.runOnlyPendingTimers())
    let left = waits.shift() ?? Infinity
    for (const letter of written.join(' ')) {
      await act(async () => {
        const at = box.selectionStart
        Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, box.value.slice(0, at) + letter + box.value.slice(at))
        box.setSelectionRange(at + 1, at + 1)
        box.dispatchEvent(new InputEvent('input', {bubbles: true, inputType: 'insertText', data: letter}))
      })
      if (left-- > 0) continue
      await catchUp()
      left = waits.shift() ?? Infinity
    }
    await catchUp()
    expect(box.value).toBe(written.join(' ').replaceAll(SHORT[0], SHORT[1]).replaceAll(LONG[0], LONG[1]))
  } finally {
    await act(async () => root.unmount())
    page.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
}))
