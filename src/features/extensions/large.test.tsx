// What's only for code of many MB: taking it from a file, getting and sending it with a way out, and comparing it elsewhere.
import {act, useState} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import type {Following} from '@/chat/api'
import {Larger, MOST_IN_FILE} from '../../../shared/codeFile'
import {Changes, ChangesOrAll} from './Changes'
import {compare} from './compare'
import type {Asked} from './compareWorker'
import {Code, CodeField} from './Shown'
import {Progress, sizeIn, useTransfer} from './transfer'

let page: HTMLElement
let root: Root
const draw = (what: React.ReactNode) => act(async () => root.render(what))
const button = (name: string) => [...page.querySelectorAll('button')].find(({textContent}) => textContent === name)
const press = (name: string) => act(async () => button(name)!.click())
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  page = document.body.appendChild(document.createElement('main'))
  root = createRoot(page)
})
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

describe('the field for code', () => {
  const LONG = `/** @name Long */\n${'x()\n'.repeat(250_001)}`
  const changed = vi.fn()
  const Field = ({start = ''}) => {
    const [source, setSource] = useState(start)
    return <CodeField source={source} onChange={next => { changed(next); setSource(next) }} />
  }
  const take = async (file: Blob & {size: number}) => {
    const input = page.querySelector<HTMLInputElement>('input[type=file]')!
    Object.defineProperty(input, 'files', {configurable: true, value: [file]})
    await act(async () => input.dispatchEvent(new Event('change', {bubbles: true})))
    await vi.waitFor(() => act(async () => {}))
  }
  beforeEach(() => changed.mockClear())

  it('takes a file, with every character', async () => {
    await draw(<Field />)
    await take(new File(['\uFEFFx()\r\n'], 'x.js'))
    await vi.waitFor(() => expect(changed.mock.calls).toEqual([['\uFEFFx()\r\n']]))
    expect(page.querySelector('textarea')).not.toBeNull()
  })

  it('shows long code without a text box, which would take too long for each letter, and leads back to one', async () => {
    await draw(<Field />)
    await take(new File([LONG], 'x.js'))
    await vi.waitFor(() => expect(page.querySelector('textarea')).toBeNull())
    expect(page.querySelector('pre')!.textContent === LONG).toBe(true)
    await press('Begin anew')
    expect([changed.mock.lastCall, page.querySelector('textarea')!.value]).toEqual([[''], ''])
  })

  it('takes long code also when it’s pasted, where the cursor is', async () => {
    await draw(<Field start="ab" />)
    const field = page.querySelector('textarea')!
    field.setSelectionRange(1, 1)
    const pasting = (text: string) => Object.assign(new Event('paste', {bubbles: true, cancelable: true}), {clipboardData: {getData: () => text}})
    await act(async () => field.dispatchEvent(pasting(LONG)))
    expect(changed.mock.lastCall![0] === `a${LONG}b`).toBe(true)
    await draw(<Field key="another" />)
    const short = pasting('short')
    await act(async () => page.querySelector('textarea')!.dispatchEvent(short))
    expect(short.defaultPrevented, 'the browser does that, with a way to undo it').toBe(false)
  })

  it.each([['too long', Object.defineProperty(new Blob(['x']), 'size', {value: MOST_IN_FILE + 1}), 'too long: 50.1 MB'], ['no text', new Blob([new Uint8Array([0xff, 0xfe, 0])]), 'has to be text']])('says so if a file is %s, and leaves what’s there', async (_, file, why) => {
    await draw(<Field start="mine" />)
    await take(file)
    await vi.waitFor(() => expect(page.querySelector('[role=alert]')?.textContent).toContain(why))
    expect([changed.mock.calls, page.querySelector('textarea')!.value]).toEqual([[], 'mine'])
  })
})

it('copies code as it is, also out of a line that’s drawn in pieces', async () => {
  const source = `/** @name Long */ ${'x'.repeat(25_000)}\ny()`
  await draw(<Code source={source} />)
  const [pre, pieces] = [page.querySelector('pre')!, page.querySelectorAll('.stretch')]
  expect(pieces.length).toBeGreaterThan(2)
  const copy = async (from: Node, to: Node) => {
    getSelection()!.setBaseAndExtent(from, 0, to, to.childNodes.length)
    const setData = vi.fn()
    const event = Object.assign(new Event('copy', {bubbles: true, cancelable: true}), {clipboardData: {setData}})
    await act(async () => pre.dispatchEvent(event))
    return [setData.mock.calls.flat()[1] as string | undefined, event.defaultPrevented]
  }
  const [copied, isOurs] = await copy(pre, pre)
  expect([copied === source, isOurs]).toEqual([true, true])
  expect(await copy(page, page), 'with words around it, that’s for the browser').toEqual([undefined, false])
})

describe('getting and sending', () => {
  let transfer: ReturnType<typeof useTransfer>
  const Showing = () => {
    transfer = useTransfer()
    return <Progress transfer={transfer} />
  }
  const begin = async (size: number | null) => {
    const {promise, resolve} = Promise.withResolvers<string>()
    let following!: Following
    let ended!: Promise<string>
    await act(async () => {
      ended = transfer.follow(size, given => {
        following = given
        return promise
      }).catch((why: Error) => why.message)
    })
    return {ended, resolve, following}
  }

  it('says how far it is, and ends when somebody calls that off, also if it came at the same moment', async () => {
    await draw(<Showing />)
    const {ended, resolve, following} = await begin(48_000_000)
    await act(async () => following.onProgress!(12_000_000))
    expect([page.textContent, page.querySelector('progress')!.value]).toEqual(['12 MB of 48 MBCancel', 12_000_000])
    await press('Cancel')
    expect(following.signal!.aborted).toBe(true)
    await act(async () => resolve('late'))
    expect([await ended, page.textContent]).toEqual(['You called that off.', ''])
  })

  it('says nothing of what’s there in a moment, and ends with the page', async () => {
    await draw(<Showing />)
    const {ended, following, resolve} = await begin(300_000)
    await act(async () => following.onProgress!(1000))
    expect(page.textContent).toBe('')
    await draw(null)
    expect(following.signal!.aborted).toBe(true)
    resolve('late')
    expect(await ended).toBe('You called that off.')
  })

  it('knows the size of what somebody was only told about', () => expect([sizeIn(new Larger(7)), sizeIn(new Error('no'))]).toEqual([7, null]))
})

describe('comparing large code', () => {
  const lines = (n: number, changed = -1) => Array.from({length: n}, (_, i) => (i === changed ? 'changed' : `line ${i}`)).join('\n')
  const workers: {asked?: Asked; ended: boolean; onmessage?: (event: {data: unknown}) => void; onerror?: (event: {message: string}) => void}[] = []
  beforeEach(() => {
    workers.length = 0
    vi.stubGlobal('Worker', class {
      ended = false
      asked?: Asked
      constructor() { workers.push(this) }
      postMessage(asked: Asked) { this.asked = asked }
      terminate() { this.ended = true }
    })
  })
  const [BEFORE, NOW] = [lines(60_000), lines(60_000, 7)]

  it('is done on a thread of its own, and says so until it’s ready', async () => {
    await draw(<ChangesOrAll before={BEFORE} now={NOW} />)
    expect([page.textContent!.startsWith('Looking at what changed…'), page.querySelector('pre')!.textContent === NOW]).toEqual([true, true])
    const [worker] = workers
    await act(async () => worker.onmessage!({data: compare(worker.asked!.before, worker.asked!.now)}))
    expect(page.querySelector('pre')!.textContent === NOW, 'nothing changes under a finger').toBe(true)
    await press('Show only what changed')
    expect([page.textContent!.includes('1 line new, 1 line gone'), worker.ended, workers.length]).toEqual([true, true, 1])
  })

  it('leaves it to all of the code if that fails or takes too long, and ends with the page', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
    await draw(<Changes before={BEFORE} now={NOW} otherwise="All of it" />)
    await act(async () => workers[0].onerror!({message: 'no memory'}))
    expect(page.textContent).toContain('Too much is different')
    await draw(<Changes before={NOW} now={BEFORE} otherwise="All of it" />)
    expect(page.textContent).toBe('Looking at what changed…All of it')
    await act(async () => vi.advanceTimersByTimeAsync(20_000))
    expect(page.textContent).toContain('Too much is different')
    await draw(<Changes before={BEFORE} now={`${NOW}x`} />)
    await draw(null)
    expect(workers.map(({ended}) => ended)).toEqual([true, true, true])
  })

  it('needs none for what’s done in a moment', async () => {
    await draw(<Changes before={lines(20)} now={lines(20, 7)} />)
    expect([page.textContent!.includes('1 line new'), workers.length]).toEqual([true, 0])
  })
})
