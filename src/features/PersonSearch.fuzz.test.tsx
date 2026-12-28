import fc from 'fast-check'
import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, beforeEach, expect, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import {addressIn} from '@/chat/address'
import type {Person} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {fuzz, mostly} from '@/fuzz.testing'
import {PersonSearch} from './PersonSearch'

// Somebody types addresses and chooses people, while the server and the choices are answered in any order, and some fail.
// What it shows in the end depends only on what's typed then and on the answer to that.

const [KNOWN, THERE, NOBODY, NOBODY_EITHER] = ['@ann:x', '@bea:x', '@cat:x', '@dan:x']
const WHY = 'Their server is quiet.'
const toPerson = (id: string): Person => ({id, name: id, me: false, picture: null})

type Step = {do: 'type'; text: string; pauses: boolean} | {do: 'answer' | 'end'; nth: number; works: boolean} | {do: 'choose'}
const text = fc.constantFrom('', THERE, THERE, NOBODY, NOBODY_EITHER)
/** Counted from the newest, which is mostly the one. */
const nth = fc.constantFrom(0, 0, 0, 1, 2)
const take = <T,>(all: T[], fromEnd: number): T | undefined => all.splice(all.length - 1 - fromEnd, fromEnd < all.length ? 1 : 0)[0]
const step: fc.Arbitrary<Step> = fc.oneof(
  {weight: 3, arbitrary: fc.record({do: fc.constant('type' as const), text, pauses: mostly})},
  {weight: 4, arbitrary: fc.record({do: fc.constant('answer' as const), nth, works: mostly})},
  {weight: 1, arbitrary: fc.record({do: fc.constant('end' as const), nth, works: fc.boolean()})},
  {weight: 2, arbitrary: fc.record({do: fc.constant('choose' as const)})},
)

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']}) // how long to go on is decided by the real clock
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

fuzz('goes by what’s typed now, in whatever order the answers come', 60, fc.asyncProperty(fc.array(step, {maxLength: 20}), text, fc.boolean(), async (steps, last, works) => {
  const asked: {id: string; answer: (works: boolean) => void}[] = []
  const chosen: {text: string; end: (worked: boolean) => void}[] = []
  const failedFor = new Set<string>()
  const chat = standIn({
    joining: {addressIn},
    people: {
      known: async () => [toPerson(KNOWN)], met: async () => [],
      lookUp: id => new Promise<Person | null>((resolve, reject) => asked.push({id, answer: isAnswered => {
        if (isAnswered) return resolve(id === THERE ? toPerson(id) : null)
        failedFor.add(id)
        reject(new Error(WHY))
      }})),
    },
  })
  const page = document.createElement('div')
  const root = createRoot(page)
  const box = () => page.querySelector('input')!
  const rows = () => [...page.querySelectorAll<HTMLElement>('.person-row')]
  const offered = () => rows().map(row => row.querySelector('small')!.textContent)
  let typed = ''
  const type = (now: string, pauses: boolean) => act(async () => {
    typed = now
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box(), now)
    box().dispatchEvent(new Event('input', {bubbles: true}))
    await vi.advanceTimersByTimeAsync(pauses ? 1000 : 10)
  })
  const check = () => {
    expect(box().value).toBe(typed)
    if (typed === '') expect(offered()).toEqual([KNOWN])
    for (const id of offered()) expect(id === KNOWN || id === THERE || (id === typed && failedFor.has(typed)), `${id} is offered for “${typed}”`).toBe(true)
  }
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><PersonSearch onPick={() => new Promise<boolean>(end => chosen.push({text: typed, end}))} /></AppProvider>))
  for (const one of steps) {
    if (one.do === 'type') await type(one.text, one.pauses)
    else if (one.do === 'choose') await act(async () => rows()[0]?.click())
    else if (one.do === 'answer') await act(async () => take(asked, one.nth)?.answer(one.works))
    else {
      const choice = take(chosen, one.nth)
      if (choice && one.works && choice.text === typed) typed = ''
      await act(async () => choice?.end(one.works))
    }
    check()
  }
  await type('', true) // so that the last one is asked about anew
  await type(last, true)
  const now = last === '' ? null : asked.pop()!
  await act(async () => now?.answer(works))
  for (const late of asked) await act(async () => late.answer(!works))
  check()
  const isMissing = last !== '' && last !== THERE
  expect(offered()).toEqual(last === '' ? [KNOWN] : isMissing && works ? [] : [last])
  if (isMissing) expect(page.querySelector('p')!.textContent).toMatch(works ? /^Nobody has the address/ : WHY)
  await act(async () => root.unmount())
}))

const NAMES = ['kim', 'Kim', 'kimberly', 'old.kim', 'kimono']
const someone = fc.record({name: fc.constantFrom(...NAMES), server: fc.constantFrom('a', 'b')}).map(({name, server}): Person => ({id: `@${name}:${server}`, name: 'Kim', me: false, picture: null}))
const some = fc.uniqueArray(someone, {maxLength: 6, selector: ({id}) => id})
const turn = fc.oneof(
  fc.record({word: fc.constantFrom('ki', 'kim', '@kim', 'kimo', '')}),
  fc.record({fromEnd: nth, people: some}),
)
const isExact = (id: string, word: string) => id.toLowerCase().startsWith(`@${word.replace('@', '')}:`)

fuzz('puts nobody before those who are there already, except while somebody types', 60, fc.asyncProperty(some, some, fc.array(turn, {maxLength: 15}), async (known, met, turns) => {
  const open: ((people: Person[]) => void)[] = []
  const later = () => new Promise<Person[]>(resolve => open.push(resolve))
  const chat = standIn({joining: {addressIn}, people: {known: async () => known, met: () => later().then(() => met.map(person => ({...person, roomIds: []}))), find: later}})
  const page = document.createElement('div')
  const root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><PersonSearch onPick={() => {}} /></AppProvider>))
  const offered = () => [...page.querySelectorAll('.person-row small')].map(({textContent}) => textContent)
  const strangers = (ids: string[]) => ids.filter(id => ![...known, ...met].some(person => person.id === id))
  for (const one of turns) {
    const before = offered()
    if ('word' in one) {
      if (one.word === page.querySelector('input')!.value) continue // nothing is typed then
      await act(async () => {
        const box = page.querySelector('input')!
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, one.word)
        box.dispatchEvent(new Event('input', {bubbles: true}))
        await vi.advanceTimersByTimeAsync(1000)
      })
      const exact = strangers(offered()).map(id => isExact(id, one.word))
      expect(exact, 'the exact ones first').toEqual(exact.toSorted((a, b) => Number(b) - Number(a)))
    } else {
      await act(async () => take(open, one.fromEnd)?.(one.people))
      expect(offered().slice(0, before.length)).toEqual(before)
    }
  }
  await act(async () => root.unmount())
}))
