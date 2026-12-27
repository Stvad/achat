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

// Somebody types names one after the other, and the page gets to each of them sooner or later. By then, any number of letters can follow.

const setNative = (box: HTMLTextAreaElement, text: string) => Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(box, text)
const write = (box: HTMLTextAreaElement, words: string, data = words) => {
  const {value, selectionStart: from, selectionEnd: to} = box
  setNative(box, value.slice(0, from) + words + value.slice(to))
  box.setSelectionRange(from + words.length, from + words.length)
  box.dispatchEvent(new InputEvent('input', {bubbles: true, inputType: 'insertText', data}))
}
const newChat = () => ({subscribe: () => () => {}, version: () => 0, threads: {here: null}}) as unknown as ChatApi
const NAMES = {':a:': 'A', ':bb:': 'a longer one', ':ccc:': '\u{1F525}'}
const names = composerSuggestersFacet.of({id: 'names', trigger: /(?<=^| ):[abc]+:$/, suggest: async ([name]) => {
  const text = NAMES[name as keyof typeof NAMES]
  return text ? [{id: name, label: name, text, atOnce: true}] : []
}})
const runtime = resolveFacetRuntimeSync([names])
/** How many of the waiting timers get their turn after each letter. */
const turns = fc.array(fc.oneof({weight: 5, arbitrary: fc.constant(0)}, fc.nat(3)), {minLength: 1, maxLength: 60})
const words = fc.array(fc.constantFrom(...Object.keys(NAMES), 'so', 'x', ':d:'), {minLength: 1, maxLength: 7})

fuzz('takes every name once, in its place, however far somebody is by then', 60, fc.asyncProperty(words, turns, async (words, turns) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers({toFake: ['setTimeout']})
  // React doesn't always say that the cursor moved.
  const keepQuiet = (event: Event) => event.stopImmediatePropagation()
  addEventListener('selectionchange', keepQuiet, true)
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  try {
    await act(async () => root.render(<AppProvider chat={newChat()} runtime={runtime}><Composer roomId="a" /></AppProvider>))
    const box = page.querySelector('textarea')!
    document.execCommand = (_, __, text = '') => {
      write(box, text)
      return true
    }
    box.focus()
    for (const [i, letter] of [...words.join(' ')].entries()) {
      await act(async () => write(box, letter))
      for (let turn = 0; turn < turns[i % turns.length]; turn++) await act(async () => void vi.advanceTimersToNextTimer())
    }
    // One by one, because the page looks again after each.
    for (let i = 0; i < 40; i++) await act(async () => void vi.advanceTimersToNextTimer())
    expect(box.value).toBe(words.map(word => NAMES[word as keyof typeof NAMES] ?? word).join(' '))
    expect(box.selectionStart).toBe(box.value.length)
  } finally {
    await act(async () => root.unmount())
    page.remove()
    vi.useRealTimers()
    vi.unstubAllGlobals()
    delete (document as Partial<Document>).execCommand
    removeEventListener('selectionchange', keepQuiet, true)
  }
}))
