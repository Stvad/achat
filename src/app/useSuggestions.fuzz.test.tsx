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
const NAMES: Partial<Record<string, string>> = {':a:': 'A', ':bb:': 'a longer one', ':ccc:': '\u{1F525}', ':ab:': ':ab:!'}
/** The same place in the text, whether a name before it has been taken or not. */
const replaced = (text: string) => text.replace(/(?<=^| ):[abc]+:(?= |$)/g, name => NAMES[name] ?? name)
const token = fc.record({
  word: fc.constantFrom(...Object.keys(NAMES), 'so', 'x', ':d:'),
  /** The answer to it takes longer than the next letter. */
  isLate: fc.integer({min: 0, max: 5}).map(n => n === 0),
})
/** What happens after a letter: how many of the timers that wait get their turn, and whether somebody goes elsewhere with the cursor before that. */
const pause = fc.record({saysMoved: fc.boolean(), turns: fc.oneof({weight: 5, arbitrary: fc.constant(0)}, fc.nat(3)), goesTo: fc.option(fc.nat(100), {freq: 12})})

fuzz('takes every name that was written whole, once and in its place, unless somebody went elsewhere, and leaves the cursor and all else alone', 80, fc.asyncProperty(fc.array(token, {minLength: 1, maxLength: 7}), fc.array(pause, {minLength: 1, maxLength: 60}), async (tokens, pauses) => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const waiting: (() => void)[] = []
  vi.stubGlobal('setTimeout', (act: () => void) => waiting.push(act))
  /** React doesn't always say that the cursor moved. */
  let isQuiet = true
  const keepQuiet = (event: Event) => { if (isQuiet) event.stopImmediatePropagation() }
  addEventListener('selectionchange', keepQuiet, true)
  const page = document.body.appendChild(document.createElement('div'))
  const root = createRoot(page)
  let isLate = false
  const late: (() => void)[] = []
  const names = composerSuggestersFacet.of({id: 'names', trigger: /(?<=^| ):[abc]+:$/, suggest: async ([name]) => {
    if (isLate) await new Promise<void>(resolve => { late.push(resolve) })
    const text = NAMES[name]
    return text ? [{id: name, label: name, text, atOnce: true}] : []
  }})
  const chat = {subscribe: () => () => {}, version: () => 0, threads: {here: null}} as unknown as ChatApi
  try {
    await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([names])}><Composer roomId="a" /></AppProvider>))
    const box = page.querySelector('textarea')!
    document.execCommand = (_, __, text = '') => {
      write(box, text)
      return true
    }
    box.focus()
    /** One at a time, because the page looks again after each. */
    const turn = async (saysMoved: boolean) => {
      await act(async () => waiting.shift()?.())
      isQuiet = !saysMoved
      await act(async () => void document.dispatchEvent(new Event('selectionchange')))
      isQuiet = true
    }
    let hasLeft = false
    let nth = 0
    for (const [i, each] of tokens.entries()) {
      for (const letter of `${i ? ' ' : ''}${each.word}`) {
        await act(async () => {
          write(box, letter)
          late.splice(0).forEach(answer => answer())
          isLate = each.isLate
        })
        const {turns, goesTo, saysMoved} = pauses[nth++ % pauses.length]
        const at = goesTo !== null && goesTo < box.value.length ? goesTo : null
        if (at !== null) {
          hasLeft = true
          box.setSelectionRange(at, at)
        }
        const left = box.value.slice(0, box.selectionStart)
        for (let n = 0; n < turns; n++) {
          await turn(saysMoved)
          if (at !== null) expect(replaced(box.value.slice(0, box.selectionStart)), 'the cursor stays where they went').toBe(replaced(left))
        }
        if (at !== null) box.setSelectionRange(box.value.length, box.value.length)
      }
    }
    isLate = false
    await act(async () => late.splice(0).forEach(answer => answer()))
    for (let i = 0; i < 40; i++) await turn(pauses[i % pauses.length].saysMoved)
    const all = tokens.map(({word}) => word)
    const ways = tokens.map(({word, isLate}) => (NAMES[word] === undefined ? [word] : isLate || hasLeft ? [word, NAMES[word]] : [NAMES[word]]))
    const isRight = (rest: string, from = 0): boolean => (from === ways.length ? rest === '' : ways[from].some(way => {
      const next = `${from ? ' ' : ''}${way}`
      return rest.startsWith(next) && isRight(rest.slice(next.length), from + 1)
    }))
    expect(isRight(box.value), `“${box.value}” of “${all.join(' ')}”`).toBe(true)
    expect(box.selectionStart).toBe(box.value.length)
  } finally {
    await act(async () => root.unmount())
    page.remove()
    vi.unstubAllGlobals()
    delete (document as Partial<Document>).execCommand
    removeEventListener('selectionchange', keepQuiet, true)
  }
}))
