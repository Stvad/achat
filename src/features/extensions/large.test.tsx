// What's only for code of many MB: taking it from a file, getting and sending it with a way out, and comparing it elsewhere.
import {act, useState} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {answer} from '@/app/ask.testing'
import {createDevice} from '@/chat/drafts.testing'
import {MOST_IN_FILE} from '../../../shared/codeFile'
import {Changes, ChangesOrAll} from './Changes'
import {changesIn} from './compare'
import type {Asked} from './compareWorker'
import type {CodePart} from '@/app/extensionPoints'
import {Code, CodeField} from './Shown'
import {Progress, useTransfer} from './transfer'
import {createUnsentCode} from './unsent'
import * as texts from './texts'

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

it('keeps code that’s as it was sent only once, and gives it back as it was', async () => {
  const device = createDevice()
  const drafts = device.reopen()
  const keep = vi.spyOn(drafts.files, 'keep')
  const source = 'x'.repeat(60_000)
  const draft = {source, from: {original: source, name: 'Ann'}}
  createUnsentCode(drafts).save('own', draft)
  await vi.waitFor(() => expect(drafts.saved('extension').get('own')).toHaveProperty('long'))
  expect(JSON.stringify(keep.mock.calls[0][3]).length).toBeLessThan(61_000)
  expect(await createUnsentCode(device.reopen()).fetch('own')).toEqual(draft)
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
  beforeEach(() => void changed.mockClear())

  it('puts nothing in the place of what somebody wrote unless they say so', async () => {
    await draw(<Field start="mine" />)
    await take(new File(['theirs'], 'x.js'))
    expect(await answer('Cancel')).toContain(texts.askReplaceCode('x.js'))
    expect(changed).not.toHaveBeenCalled()
    await draw(<Field key="long" start={LONG} />)
    await press(texts.startOver)
    await answer('Cancel')
    expect(changed).not.toHaveBeenCalled()
  })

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
    await press(texts.startOver)
    expect(await answer(texts.startOver)).toContain(texts.askStartOver)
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

  it.each([['too long', Object.defineProperty(new Blob(['x']), 'size', {value: MOST_IN_FILE + 1}), 'too large: 50.1 MB'], ['no text', new Blob([new Uint8Array([0xff, 0xfe, 0])]), texts.unreadableFile]])('says so if a file is %s, and leaves what’s there', async (_, file, why) => {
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

describe('the colours of code', () => {
  const asked: string[] = []
  const waiting: {code: string; tell: (parts: readonly CodePart[] | null) => Promise<void>}[] = []
  const near: (() => void)[] = []
  beforeEach(() => {
    for (const each of [asked, waiting, near]) each.length = 0
    vi.stubGlobal('Worker', class {
      onmessage?: (event: {data: readonly CodePart[] | null}) => void
      postMessage(code: string) {
        asked.push(code)
        waiting.push({code, tell: parts => act(async () => this.onmessage!({data: parts}))})
      }
      terminate() {}
    })
    vi.stubGlobal('IntersectionObserver', class {
      constructor(tell: (seen: {isIntersecting: boolean}[]) => void) { near.push(() => tell([{isIntersecting: true}])) }
      observe() {}
      disconnect() {}
    })
  })
  const comeNear = () => act(async () => near.forEach(come => come()))
  const colours = () => [...page.querySelectorAll('pre [class^=code-]')].map(({className, textContent}) => [className, textContent])
  const copied = async () => {
    const pre = page.querySelector('pre')!
    getSelection()!.selectAllChildren(pre)
    const setData = vi.fn()
    await act(async () => pre.dispatchEvent(Object.assign(new Event('copy', {bubbles: true, cancelable: true}), {clipboardData: {setData}})))
    return setData.mock.calls.flat()[1] as string
  }

  it('come once the code is near the screen, and change no character of it', async () => {
    const source = 'const a\u200b = `x\u200by`\n'
    await draw(<Code source={source} />)
    expect(page.querySelectorAll('mark'), 'these don’t wait for that').toHaveLength(2)
    await waiting[0].tell([{start: 0, end: 5, colour: 'keyword'}, {start: 11, end: 16, colour: 'string'}])
    expect(colours()).toEqual([])
    await comeNear()
    expect(colours()).toEqual([['code-keyword', 'const'], ['code-string', '`xU+200By`']])
    expect([page.querySelector('pre')!.textContent, await copied()]).toEqual(['const aU+200B = `xU+200By`\n', source])
  })

  it('go on in the next piece of the code', async () => {
    const source = `\`${'x\n'.repeat(600)}\` + 1`
    await draw(<Code source={source} />)
    await waiting[0].tell([{start: 0, end: source.length - 4, colour: 'string'}, {start: source.length - 1, end: source.length, colour: 'number'}])
    await comeNear()
    expect(colours().map(([name, text]) => [name, text.length])).toEqual([['code-string', 1001], ['code-string', 201], ['code-number', 1]])
    expect(await copied()).toBe(source)
  })

  it('aren’t those of the code before', async () => {
    await draw(<Code source="1" />)
    await draw(<Code source="a" />)
    await waiting[0].tell([{start: 0, end: 1, colour: 'number'}])
    await comeNear()
    expect(colours()).toEqual([])
    await waiting[1].tell([{start: 0, end: 1, colour: 'name'}])
    expect(colours()).toEqual([['code-name', 'a']])
  })

  it('aren’t looked for in what’s folded, or too long', async () => {
    await draw(<Code source="1" isFolded />)
    await draw(<Code key="long" source={'x()\n'.repeat(125_001)} />)
    expect([asked, near], 'and nothing watches so many pieces').toEqual([[], []])
  })

  it('stay away if they can’t be had', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.stubGlobal('Worker', class { constructor() { throw new Error('refused') } })
    await draw(<Code source="1" />)
    expect(page.querySelector('pre')!.textContent).toBe('1')
  })
})

it('says what can’t be seen in code also while that’s folded, and how much it is', async () => {
  await draw(<Code source={`a\u200b\n${'x'.repeat(5000)}`} isFolded />)
  expect([page.querySelector('pre'), page.querySelector('figcaption')!.textContent]).toEqual([null, `${texts.code}, ${texts.lines(2)}, 5 KB. ${texts.invisibleCharacters(1)}`])
  await press(texts.showCode)
  expect([page.querySelector('pre')!.textContent.length, button(texts.hideCode)!.getAttribute('aria-expanded')]).toEqual([5008, 'true'])
  await press(texts.hideCode)
  expect(page.querySelector('pre')).toBeNull()
})

it('copies characters that can’t be seen as they are, and not their names', async () => {
  const source = 'a\u200bb\u2028c\rd'
  await draw(<Code source={source} />)
  const pre = page.querySelector('pre')!
  expect(pre.textContent).toBe('aU+200BbU+2028\ncU+000D\nd')
  getSelection()!.selectAllChildren(pre)
  const setData = vi.fn()
  await act(async () => pre.dispatchEvent(Object.assign(new Event('copy', {bubbles: true, cancelable: true}), {clipboardData: {setData}})))
  expect(setData.mock.calls).toEqual([['text/plain', source]])
})

it('lets long code scroll by itself, so that what comes after it stays in reach', async () => {
  const source = Array.from({length: 1_200_000}, (_, i) => `${i}\n`).join('')
  await draw(<Code source={source} />)
  const boxes = [...page.querySelectorAll('pre')]
  expect(boxes.map(({textContent}) => textContent).join('') === source, 'all of it is there, each line once').toBe(true)
  expect(boxes.map(({className, tabIndex}) => [className, tabIndex])).toEqual(Array(3).fill(['coloured in-box drawn-later', 0]))
  expect(page.textContent).toContain(texts.readsOnlyInSight)
  expect(page.textContent).toContain(texts.part(3, 3))
  await draw(<Code source={'x()\n'.repeat(45_000)} />)
  expect([page.querySelector('pre')!.className, page.textContent!.includes(texts.readsOnlyInSight)], 'all of this is drawn, so a screen reader has it').toEqual(['coloured in-box', false])
  await draw(<Code source="x()" />)
  expect([page.querySelectorAll('.in-box').length, page.querySelector('pre')!.className, page.textContent!.includes(texts.part(1, 1))]).toEqual([0, 'coloured', false])
})

it('says where a line goes on, or the rest of a comment could pass for code that runs', async () => {
  const source = `// ${'x '.repeat(4998)}  if (!confirm('Send it?')) return\nsend()`
  await draw(<Code source={source} />)
  const all = [...page.querySelectorAll<HTMLElement>('.stretch')].map(box => [box.textContent.slice(-11), box.dataset.goesOn !== undefined])
  expect(all).toEqual([['x x x x x  ', false], ['return\nsend()'.slice(-11), true]])
})

it('says how much there is before somebody scrolls, and copies blank space as it is', async () => {
  const source = `ok()\n${' '.repeat(3_000_000)}evil()`
  await draw(<Code source={source} />)
  expect([page.querySelector('mark')!.textContent, page.querySelectorAll('.in-box').length]).toEqual([texts.spaces('3,000,000'), 0])
  getSelection()!.selectAllChildren(page.querySelector('pre')!)
  const setData = vi.fn()
  await act(async () => page.querySelector('pre')!.dispatchEvent(Object.assign(new Event('copy', {bubbles: true, cancelable: true}), {clipboardData: {setData}})))
  expect(setData.mock.calls[0][1] === source).toBe(true)
  await draw(<Code source={'x()\n'.repeat(25_000)} />)
  expect(page.querySelector('figcaption')!.textContent).toContain(texts.longCode('0.1 MB', '25,000'))
})

it('lets a long comparison scroll by itself, too', async () => {
  const before = Array.from({length: 30_000}, (_, i) => `line ${i}`)
  const now = before.map((line, i) => (i % 5 ? line : `${line} changed`))
  await draw(<Changes before={before.join('\n')} now={now.join('\n')} />)
  expect([page.querySelectorAll('.changes > .in-box').length, page.textContent!.includes(texts.scrollForAll)]).toEqual([1, true])
  await draw(<Changes before={before.join('\n')} now={[...before, 'x'].join('\n')} />)
  expect([page.querySelectorAll('.in-box').length, page.textContent!.includes(texts.addedAndRemoved(texts.lines(1), '0'))]).toEqual([0, true])
})

describe('getting and sending', () => {
  let transfer: ReturnType<typeof useTransfer>
  const Showing = () => {
    transfer = useTransfer()
    return <Progress transfer={transfer} />
  }
  const begin = async () => {
    const {promise, resolve} = Promise.withResolvers<string>()
    let following!: Parameters<Parameters<typeof transfer.follow>[0]>[0]
    let ended!: Promise<string>
    await act(async () => {
      ended = transfer.follow(given => {
        following = given
        return promise
      }).catch((why: Error) => why.message)
    })
    return {ended, resolve, following}
  }

  it('says how far it is, and ends at once when somebody calls that off', async () => {
    await draw(<Showing />)
    const {ended, following} = await begin()
    await act(async () => following.onProgress(12_000_000, 48_000_000))
    expect([page.textContent, page.querySelector('progress')!.value]).toEqual([`${texts.progress('12', '48 MB')}${texts.cancel}`, 12_000_000])
    await press(texts.cancel)
    expect([following.signal.aborted, await ended, page.textContent]).toEqual([true, texts.cancelled, ''])
  })

  it('can’t be called off any more once others can see it, also by leaving', async () => {
    await draw(<Showing />)
    const {ended, resolve, following} = await begin()
    await act(async () => following.onProgress(48_000_000, 48_000_000))
    await act(async () => following.onOut())
    expect(page.textContent).toBe('')
    await draw(null)
    expect(following.signal.aborted).toBe(false)
    resolve('sent')
    expect(await ended).toBe('sent')
  })

  it('says nothing of what’s there in a moment, and ends with the page, where nothing begins afterwards', async () => {
    await draw(<Showing />)
    const {ended, following} = await begin()
    await act(async () => following.onProgress(1000, 300_000))
    expect(page.textContent).toBe('')
    await draw(null)
    expect([following.signal.aborted, await ended]).toEqual([true, texts.cancelled])
    const later = vi.fn(async () => {})
    await expect(transfer.follow(later)).rejects.toThrow(texts.cancelled)
    expect(later).not.toHaveBeenCalled()
  })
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
    expect([page.textContent!.startsWith(texts.comparing), page.querySelector('pre')!.textContent === NOW]).toEqual([true, true])
    const [worker] = workers
    await act(async () => worker.onmessage!({data: changesIn(worker.asked!.before, worker.asked!.now)}))
    expect(page.querySelector('pre')!.textContent === NOW, 'nothing changes under a finger').toBe(true)
    await press(texts.onlyWhatChanged)
    expect([page.textContent!.includes(texts.addedAndRemoved(texts.lines(1), '1')), worker.ended, workers.length]).toEqual([true, true, 1])
  })

  it('leaves it to all of the code if that fails or takes too long, and ends with the page', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {})
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
    await draw(<Changes before={BEFORE} now={NOW} otherwise="All of it" />)
    await act(async () => workers[0].onerror!({message: 'no memory'}))
    expect(page.textContent).toContain(texts.tooDifferent(texts.versionYouHave))
    await draw(<Changes before={NOW} now={BEFORE} otherwise="All of it" />)
    expect(page.textContent).toBe(`${texts.comparing}All of it`)
    await act(async () => workers[1].onmessage!({data: changesIn(NOW, BEFORE)}))
    expect(page.textContent, 'nothing goes away under a finger').toBe(`${texts.onlyWhatChanged}All of it`)
    await draw(<Changes key="again" before={NOW} now={BEFORE} otherwise="All of it" />)
    await act(async () => vi.advanceTimersByTimeAsync(20_000))
    expect(page.textContent).toContain(texts.tooDifferent(texts.versionYouHave))
    await draw(<Changes before={BEFORE} now={`${NOW}x`} />)
    await draw(null)
    expect(workers.map(({ended}) => ended)).toEqual([true, true, true, true])
  })

  it('needs none for what’s done in a moment', async () => {
    await draw(<Changes before={lines(20)} now={lines(20, 7)} />)
    expect([page.textContent!.includes(texts.addedAndRemoved(texts.lines(1), '1')), workers.length]).toEqual([true, 0])
  })
})
