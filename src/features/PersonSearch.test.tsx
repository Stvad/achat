import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {AppProvider} from '@/app/context'
import type {Person} from '@/chat/api'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {typeInto} from '@/app/typing.testing'
import {addressIn} from '@/chat/address'
import {PersonSearch} from './PersonSearch'

const person = (name: string, id = `@${name}:x`): Person => ({id, name, me: false, picture: null})
let answers: Map<string, (people: Person[]) => void>
/** Somebody, nobody (null), or no answer. */
let lookUps: Map<string, {resolve: (person: Person | null) => void; reject: (error: Error) => void}>
let pick: ReturnType<typeof vi.fn<(person: Person) => Promise<boolean> | void>>
let meet: (people: Person[]) => void
let page: HTMLElement
let root: Root
beforeEach(async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.useFakeTimers()
  answers = new Map()
  lookUps = new Map()
  pick = vi.fn()
  const chat = standIn({
    people: {
      known: async () => [person('ann')], met: () => new Promise<Person[]>(resolve => { meet = resolve }),
      lookUp: (id: string) => new Promise<Person | null>((resolve, reject) => lookUps.set(id, {resolve, reject})),
      find: (text: string) => new Promise<Person[]>(resolve => answers.set(text, resolve)),
    },
    joining: {addressIn},
  })
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
  await act(async () => root.render(<AppProvider chat={chat} runtime={resolveFacetRuntimeSync([])}><PersonSearch onPick={pick} exclude={['@in:x']} /></AppProvider>))
})
afterEach(async () => {
  await act(async () => root.unmount())
  vi.useRealTimers()
  vi.unstubAllGlobals()
})
const type = (text: string) => act(async () => {
  const box = page.querySelector('input')!
  typeInto(box, text)
  await vi.advanceTimersByTimeAsync(1000)
})
const answer = (text: string, ...people: Person[]) => act(async () => answers.get(text)!(people))
const offered = () => [...page.querySelectorAll('small')].map(({textContent}) => textContent)

it('shows the answer to what was typed last, whichever comes back last', async () => {
  await type('bea')
  await type('carl')
  await answer('carl', person('found', '@1:x'))
  await answer('bea', person('found', '@2:x'))
  expect(offered()).toEqual(['@1:x'])
})

it('offers whom you have chats with, then those from groups, each once', async () => {
  await act(async () => meet([person('ann'), person('kim')]))
  expect(offered()).toEqual(['@ann:x', '@kim:x'])
})

it('never moves anybody to make room for those who are found later', async () => {
  await type('bob')
  await answer('bob', person('bob', '@bob:elsewhere'))
  expect(offered()).toEqual(['@bob:elsewhere'])
  await act(async () => meet([person('bob')]))
  expect(offered()).toEqual(['@bob:elsewhere', '@bob:x'])
})

const WRONG = '@nmae:example.org'
const box = () => page.querySelector('input')!
const said = () => page.querySelector('p')?.textContent ?? null
const tap = () => act(async () => page.querySelector<HTMLElement>('.person-row')!.click())

it('says that nobody has an address, and offers nobody', async () => {
  await type(WRONG)
  await act(async () => lookUps.get(WRONG)!.resolve(null))
  expect(said()).toBe('Nobody has the address @nmae:example.org. Check the spelling.')
  expect(offered()).toEqual([])
  expect(box().value).toBe(WRONG)
})

it('says when it can’t be known whether an address is somebody’s, and still offers it', async () => {
  await type(WRONG)
  await act(async () => lookUps.get(WRONG)!.reject(new Error('Their server is quiet.')))
  expect(said()).toBe('Their server is quiet.')
  expect(offered()).toEqual([WRONG])
  await tap()
  expect(pick).toHaveBeenCalledExactlyOnceWith({id: WRONG, name: WRONG, me: false, picture: null})
})

it('shows only people you know when nothing is typed any more, and no address that was only typed', async () => {
  await type(WRONG)
  await act(async () => lookUps.get(WRONG)!.reject(new Error('no answer')))
  await type('@kim:x')
  await act(async () => lookUps.get('@kim:x')!.resolve(person('kim')))
  expect(offered()).toEqual(['@kim:x'])
  await type('@nmae')
  expect(offered(), 'nor while it’s typed again').toEqual([])
  await type('')
  expect(offered()).toEqual(['@ann:x'])
})

it('offers somebody you know although the server says there’s nobody, without saying so', async () => {
  await type('@ann:x')
  await act(async () => lookUps.get('@ann:x')!.resolve(null))
  expect([offered(), said()]).toEqual([['@ann:x'], null])
})

it.each(['found', 'not known'])('says that somebody is in it already, and doesn’t offer them again: %s', async is => {
  await type('@in:x')
  await act(async () => (is === 'found' ? lookUps.get('@in:x')!.resolve(person('in')) : lookUps.get('@in:x')!.reject(new Error('no answer'))))
  expect([offered(), said()]).toEqual([[], '@in:x is in it already.'])
})

it('keeps what was typed if nothing came of the choice', async () => {
  let end!: (worked: boolean) => void
  pick.mockImplementation(() => new Promise<boolean>(resolve => { end = resolve }))
  await type('ann')
  await tap()
  await act(async () => end(false))
  expect(box().value).toBe('ann')
  await tap()
  await act(async () => end(true))
  expect(box().value).toBe('')
})

it('leaves alone what was typed since the choice', async () => {
  let end!: (worked: boolean) => void
  pick.mockImplementation(() => new Promise<boolean>(resolve => { end = resolve }))
  await type('ann')
  await tap()
  await type('bob')
  await act(async () => end(true))
  expect(box().value).toBe('bob')
})

it('goes by the answer about the address that’s there now, however late the others are', async () => {
  await type(WRONG)
  await type('@kim:x')
  await act(async () => lookUps.get('@kim:x')!.resolve(null))
  const right = said()
  await act(async () => lookUps.get(WRONG)!.reject(new Error('no answer')))
  expect([said(), offered()]).toEqual([right, []])
  await type(WRONG)
  await type('@kim:x')
  await act(async () => lookUps.get('@kim:x')!.reject(new Error('no answer')))
  await act(async () => lookUps.get(WRONG)!.resolve(null))
  expect([said(), offered()]).toEqual(['no answer', ['@kim:x']])
})

it('empties the box after a choice that can’t fail', async () => {
  await type('ann')
  await tap()
  expect(box().value).toBe('')
})

const at = (server: string, name = 'kim') => person('Kim', `@${name}:${server}`)
it('puts whose address is exactly what was typed before the others that the server found', async () => {
  await type('kim')
  await answer('kim', at('a', 'kimberly'), at('b', 'old-kim'), at('c'), at('d', 'Kim'))
  expect(offered()).toEqual(['@kim:c', '@Kim:d', '@kimberly:a', '@old-kim:b'])
})

it('puts them in order anew only while somebody types, with those you know first', async () => {
  await type('ki')
  await answer('ki', at('a', 'kimberly'), at('c'))
  await act(async () => meet([at('x', 'kimono')]))
  expect(offered(), 'nobody moves').toEqual(['@kimberly:a', '@kim:c', '@kimono:x'])
  await type('@kim')
  expect(offered()).toEqual(['@kimono:x', '@kim:c', '@kimberly:a'])
  await answer('@kim', at('b'))
  expect(offered()).toEqual(['@kimono:x', '@kim:c', '@kimberly:a', '@kim:b'])
})

it.each(['@kim:example.com', 'https://matrix.to/#/@kim:example.com'])('puts a whole address before those that only begin that way: %s', async typed => {
  await type('@kim')
  await answer('@kim', at('example.community'), at('example.com'))
  await type(typed)
  expect(offered()).toEqual(['@kim:example.com', '@kim:example.community'])
})

it('doesn’t mind capitals or spaces around it', async () => {
  await type('ki')
  await answer('ki', at('a', 'kimberly'), at('b'))
  await type(' Kim ')
  expect(offered()).toEqual(['@kim:b', '@kimberly:a'])
})

it('has the people you know in their usual order again after a search', async () => {
  await act(async () => meet([person('bob'), person('kim')]))
  await type('kim')
  await type('bob')
  await type('')
  expect(offered()).toEqual(['@ann:x', '@bob:x', '@kim:x'])
})
