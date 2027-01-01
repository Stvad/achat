import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, vi} from 'vitest'
import {standIn} from '@/chat/chat.testing'
import {resolveFacetRuntimeSync} from '@/facets/facet.js'
import {answer, asked} from './ask.testing'
import {AppProvider} from './context'
import {Conversation} from './Conversation'
import {openPlacesNow} from './openPlaces'
import {startTapping} from './settled.testing'

vi.mock('./Timeline', () => ({Timeline: () => null}))
vi.mock('./Composer', () => ({Composer: () => <textarea />}))
afterEach(() => {
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('is open in front of somebody as long as nothing lies over it', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  dispatchEvent(new Event('keydown'))
  const root = createRoot(document.createElement('div'))
  const draw = (here: string | null, covered: boolean) => act(async () => root.render((
    <AppProvider chat={standIn({room: () => null, threads: {here}, identities: {mayWrite: () => true, doubts: () => []}})} runtime={resolveFacetRuntimeSync([])}>
      <Conversation roomId="!r" covered={covered} />
    </AppProvider>
  )))
  await draw(null, false)
  expect(openPlacesNow()).toEqual([{roomId: '!r', threadId: null}])
  await draw(null, true)
  expect(openPlacesNow()).toEqual([])
  await draw('$t', false)
  expect(openPlacesNow()).toEqual([{roomId: '!r', threadId: '$t'}])
  await act(async () => root.unmount())
  expect(openPlacesNow()).toEqual([])
})

it('has no place to write while somebody there isn’t who was verified, until the person has confirmed that they want to', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const clock = startTapping()
  const page = document.createElement('div')
  const root = createRoot(page)
  let hasChanged = true
  const acceptChange = vi.fn(async () => { hasChanged = false })
  const person = {id: '@bea:x', name: 'Bea', me: false, picture: null}
  const chat = standIn({room: () => null, identities: {mayWrite: () => !hasChanged, doubts: () => (hasChanged ? [{person, trust: 'changed', unconfirmed: []}] : []), acceptChange}})
  const draw = () => act(async () => root.render(<AppProvider chat={{...chat}} runtime={resolveFacetRuntimeSync([])}><Conversation roomId="!r" covered={false} /></AppProvider>))
  const press = async () => {
    await clock.pass(1000)
    await clock.tap([...page.querySelectorAll('button')].find(({textContent}) => textContent === 'Write anyway'))
  }
  await draw()
  expect([page.textContent!.includes('Is this still Bea?'), page.querySelector('textarea')]).toEqual([true, null])
  await press()
  expect(await answer('Cancel')).toBe('Go on writing, although this may not be Bea?\n@bea:x\nSomeone else may have got into the account, or read along. Bea won’t count as verified until you verify them again.')
  expect(acceptChange).not.toHaveBeenCalled()
  acceptChange.mockRejectedValueOnce(new Error('No connection'))
  await press()
  await answer('Write anyway')
  expect([page.textContent!.includes('No connection'), page.querySelector('textarea')]).toEqual([true, null])
  await press()
  hasChanged = false
  await draw()
  expect(asked(), 'once it has settled by itself, a yes would take that back').toBeNull()
  expect(acceptChange).toHaveBeenCalledOnce()
  hasChanged = true
  await draw()
  await press()
  await answer('Write anyway')
  expect(acceptChange).toHaveBeenLastCalledWith('@bea:x')
  await draw()
  expect(page.querySelector('textarea')).not.toBeNull()
  await act(async () => root.unmount())
})
