import {act} from 'react'
import {createRoot} from 'react-dom/client'
import {afterEach, expect, it, vi} from 'vitest'
import {LastPushes} from './lastPushes'
import {MissingTexts} from './missingTexts'
import {LastTaps} from './notificationTaps'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

type Port = Pick<MessagePort, 'postMessage'>
const open = async (List: () => React.ReactNode, {read = async () => undefined, answer, isActive = true, waiting = null, userAgent = 'Browser/1'}: {read?: () => Promise<Response | undefined>; answer?: (port: Port) => void; isActive?: boolean; waiting?: object | null; userAgent?: string}) => {
  vi.useFakeTimers()
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.stubGlobal('keptForNotifications', {make: async () => ({match: read})})
  vi.stubGlobal('MessageChannel', class {
    port1: {close: () => void; onmessage?: (event: {data: unknown}) => void} = {close: () => {}}
    port2 = {postMessage: (data: unknown) => this.port1.onmessage?.({data})}
  })
  const active = {postMessage: (_: string, [port]: Port[]) => answer?.(port)}
  vi.stubGlobal('navigator', {userAgent, serviceWorker: {getRegistration: async () => ({active: isActive ? active : null, waiting})}})
  const page = document.createElement('div')
  await act(async () => createRoot(page).render(<List />))
  const details = page.querySelector('details')!
  await act(async () => {
    details.open = true
    details.dispatchEvent(new Event('toggle'))
  })
  await act(async () => { await vi.advanceTimersByTimeAsync(12_000) })
  shown = page
  return page.textContent
}
let shown: HTMLElement

it('says beside an empty list that an older service worker may have been at work', async () => {
  const text = await open(LastPushes, {})
  expect(text).toContain('None yet.')
  expect(text).toContain('It may be from an older version of achat')
})

it('says since when the service worker is the one here, and that it can keep notes', async () => {
  const text = await open(LastPushes, {answer: port => port.postMessage({since: new Date(2026, 0, 2, 3, 4).getTime(), ms: 7})})
  expect(text).toMatch(/is from .*3:04.*It can keep notes \(7 ms\)/)
})

it('says that a newer service worker waits, whether the one that is there answers or not', async () => {
  const waits = 'A newer one is here, and waits until this one is done.'
  expect(await open(LastPushes, {waiting: {}, answer: port => port.postMessage({ms: 7})})).toContain(waits)
  expect(await open(LastPushes, {waiting: {}})).toContain(waits)
  expect(await open(LastPushes, {answer: port => port.postMessage({ms: 7})})).not.toContain(waits)
})

it('leaves out what nobody knows', async () => {
  const text = await open(LastPushes, {answer: port => port.postMessage({ms: 7})})
  expect(text).toContain('None yet.CopyWhat shows notifications here can keep notes (7 ms).')
  expect(await open(LastPushes, {isActive: false})).toMatch(/None yet\.$/)
})

it('says on an iPad why there are no taps, and elsewhere only that there are none', async () => {
  expect(await open(LastTaps, {userAgent: 'iPad'})).toContain('from iOS 18.4 on, the system itself usually opens the chat')
  expect(await open(LastTaps, {})).toContain('None yet.')
})

it.each([['the last pushes', LastPushes], ['missing texts', MissingTexts], ['the last taps', LastTaps]])('says it below %s, also if those can’t be read, and copies it', async (_, List) => {
  const writeText = vi.fn(async () => {})
  const text = await open(List, {read: async () => { throw new Error('The browser’s storage doesn’t answer.') }, answer: port => port.postMessage({ms: 7, failure: 'UnknownError'})})
  expect(text).toContain('What shows notifications here can’t keep notes now (7 ms): UnknownError.')
  expect(shown.querySelector('.error')?.textContent).toContain('doesn’t answer')
  vi.stubGlobal('navigator', {clipboard: {writeText}})
  await act(async () => shown.querySelector('button')!.click())
  expect(writeText).toHaveBeenCalledExactlyOnceWith(`${shown.querySelector('summary')!.textContent}\nWhat shows notifications here can’t keep notes now (7 ms): UnknownError.\nThe browser’s storage doesn’t answer.`)
  expect(shown.querySelector('.error')?.textContent, 'still').toContain('doesn’t answer')
})

it('says that it’s asking until there’s an answer, and what was copied before that isn’t all', async () => {
  let port: Port | undefined
  const writeText = vi.fn<(text: string) => Promise<void>>(async () => {})
  await open(LastPushes, {read: async () => Response.json([{at: 1, agent: 'Browser/1', shown: 90}]), answer: asked => { port = asked }})
  const details = shown.querySelector('details')!
  await act(async () => { // anew
    details.open = false
    details.open = true
    await vi.advanceTimersByTimeAsync(100)
  })
  const status = () => shown.querySelector('[role=status]')!.textContent
  expect(status()).toBe('Asking what shows notifications here…')
  vi.stubGlobal('navigator', {clipboard: {writeText}})
  const copy = () => act(async () => shown.querySelector('button')!.click())
  await copy()
  expect(shown.querySelector('button')!.textContent).toBe('Copied')
  await act(async () => port!.postMessage({ms: 7}))
  expect([status(), shown.querySelector('button')!.textContent]).toEqual(['What shows notifications here can keep notes (7 ms).', 'Copy'])
  await copy()
  expect(writeText.mock.lastCall![0].split('\n').slice(0, 2)).toEqual(['Last messages announced here', 'What shows notifications here can keep notes (7 ms).'])
})

it('leaves out how reading ended for a time before', async () => {
  const answers = [async () => { await new Promise(resolve => setTimeout(resolve, 500)); throw new Error('late') }, async () => { await new Promise(resolve => setTimeout(resolve, 500)); return Response.json([]) }]
  for (const slow of answers) {
    let isFirst = true
    await open(LastPushes, {read: async () => Response.json([{at: 1, agent: 'Browser/1', shown: 90}])})
    vi.stubGlobal('keptForNotifications', {make: async () => ({match: async () => {
      if (!isFirst) return Response.json([{at: 1, agent: 'Browser/1', shown: 90}])
      isFirst = false
      return slow()
    }})})
    const details = shown.querySelector('details')!
    const toggle = (isOpen: boolean) => act(async () => {
      details.open = isOpen
      await vi.advanceTimersByTimeAsync(10)
    })
    await toggle(false)
    await toggle(true)
    await toggle(false)
    await toggle(true)
    await act(async () => { await vi.advanceTimersByTimeAsync(1000) })
    expect([shown.querySelector('.error'), shown.querySelectorAll('li').length]).toEqual([null, 1])
  }
})

it('goes by the last time it was opened, whichever answer comes last', async () => {
  let answers = false
  await open(LastPushes, {answer: port => { if (answers) port.postMessage({ms: 7}) }})
  const toggle = (isOpen: boolean) => act(async () => {
    const details = shown.querySelector('details')!
    details.open = isOpen
    details.dispatchEvent(new Event('toggle'))
    await vi.advanceTimersByTimeAsync(10)
  })
  const silent = 'didn’t answer'
  expect(shown.textContent).toContain(silent)
  await toggle(false)
  await toggle(true)
  expect(shown.textContent, 'nothing from the time before').not.toContain(silent)
  answers = true
  await toggle(false)
  await toggle(true)
  expect(shown.textContent).toContain('can keep notes (7 ms).')
  await act(async () => { await vi.advanceTimersByTimeAsync(12_000) })
  expect(shown.textContent).toContain('can keep notes (7 ms).')
})
