import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'

let page: HTMLElement
let root: Root
let isInstalled: boolean
beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  isInstalled = false
  vi.stubGlobal('matchMedia', (query: string) => ({matches: isInstalled && query === '(display-mode: standalone)'}))
  localStorage.clear()
  localStorage.setItem('achat.notifications', '{"wanted":false}')
  page = document.body.appendChild(document.createElement('div'))
})
afterEach(async () => {
  await close()
  page.remove()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})
const useDevice = (userAgent: string) => vi.stubGlobal('navigator', {userAgent, platform: '', maxTouchPoints: 5, serviceWorker: {}})

const close = async () => { if (root) await act(async () => root.unmount()) }
/** As after opening achat: what's stored survives, what's in memory doesn't. `before` happens before anything is drawn. */
const open = async (before = () => {}) => {
  await close()
  vi.resetModules()
  const [{installFeature}, {noticesFacet, settingsFacet}, {resolveFacetRuntimeSync}] = await Promise.all([import('./install'), import('@/app/extensionPoints'), import('@/facets/facet.js')])
  before()
  const runtime = resolveFacetRuntimeSync(installFeature)
  const [[Line], [Setting]] = [runtime.read(noticesFacet), runtime.read(settingsFacet)].map(all => all.map(({Component}) => Component))
  root = createRoot(page)
  await act(async () => root.render(<><Line /><Setting /></>))
}

/** Chrome's event, and what the person then answers in its dialog. */
const offer = () => {
  let answer: (outcome: 'accepted' | 'dismissed') => void
  const answered = new Promise<{outcome: string}>(resolve => { answer = outcome => resolve({outcome}) })
  const prompt = vi.fn(async () => answered)
  const event = Object.assign(new Event('beforeinstallprompt', {cancelable: true}), {prompt})
  dispatchEvent(event)
  return {event, prompt, answer: (outcome: 'accepted' | 'dismissed') => act(async () => answer(outcome))}
}
const line = () => page.querySelector('.banner')
const setting = () => page.querySelector('.settings-section')
const press = (where: Element | null, name: string) => act(async () => [...where!.querySelectorAll('button')].find(({textContent}) => textContent === name)!.click())

describe('where the browser can ask', () => {
  let chrome: ReturnType<typeof offer>
  const openWithOffer = () => open(() => { chrome = offer() })

  it('offers it, also if the browser was ready before anything was drawn', async () => {
    await openWithOffer()
    expect([line()?.textContent, setting()?.textContent]).toEqual([expect.stringContaining('Install achat'), expect.stringContaining('Install')])
    expect(chrome.event.defaultPrevented, 'so that Chrome doesn’t show a bar of its own, too').toBe(true)
  })

  it('offers nothing until the browser is ready', async () => {
    await open()
    expect(page.textContent).toBe('')
    await act(async () => void offer())
    expect([line(), setting()]).not.toContain(null)
  })

  it('moves nothing during a tap', async () => {
    await open()
    await act(async () => void dispatchEvent(new Event('pointerdown')))
    await act(async () => void offer())
    expect(page.textContent).toBe('')
    await act(async () => void dispatchEvent(new Event('pointercancel')))
    expect([line(), setting()]).not.toContain(null)
  })

  it('asks once, however often it’s told to', async () => {
    await openWithOffer()
    const {install} = await import('./installOffer')
    await act(async () => { void install(); void install() })
    expect(chrome.prompt).toHaveBeenCalledTimes(1)
  })

  it('leaves the line away after a no to the browser, and Settings has it as soon as the browser is ready again', async () => {
    await openWithOffer()
    await press(line(), 'Install')
    await chrome.answer('dismissed')
    expect(page.textContent, 'each event is good for one question').toBe('')
    await act(async () => { chrome = offer() })
    expect([line(), setting()]).toEqual([null, expect.anything()])
    await press(setting(), 'Install')
    expect(chrome.prompt).toHaveBeenCalledTimes(1)
  })

  it('keeps the next event if that comes before the answer', async () => {
    await openWithOffer()
    await press(setting(), 'Install')
    const first = chrome
    await act(async () => { chrome = offer() })
    await first.answer('dismissed')
    await press(setting(), 'Install')
    expect(chrome.prompt).toHaveBeenCalledTimes(1)
  })

  it('leaves the line away for good after “Not now”', async () => {
    await openWithOffer()
    await press(line(), 'Not now')
    expect([line(), setting()]).toEqual([null, expect.anything()])
    await openWithOffer()
    expect([line(), setting()]).toEqual([null, expect.anything()])
  })

  it('is gone once achat is installed, however that came', async () => {
    await openWithOffer()
    await act(async () => void dispatchEvent(new Event('appinstalled')))
    expect(page.textContent).toBe('')
    await openWithOffer()
    expect([line(), setting()], 'removed again, it can be installed from Settings').toEqual([null, expect.anything()])
  })

  it('isn’t there in the installed app', async () => {
    isInstalled = true
    await openWithOffer()
    expect(page.textContent).toBe('')
  })

  it('says so when the browser doesn’t ask, and can try again', async () => {
    await openWithOffer()
    chrome.prompt.mockRejectedValueOnce(new DOMException('Not allowed', 'NotAllowedError'))
    await press(line(), 'Install')
    expect(line()?.querySelector('[role=alert]')?.textContent).toContain('menu')
    await press(line(), 'Install')
    expect(chrome.prompt).toHaveBeenCalledTimes(2)
  })

  it('waits until the question about notifications is answered', async () => {
    localStorage.removeItem('achat.notifications')
    vi.stubGlobal('PushManager', class {})
    vi.stubGlobal('Notification', {permission: 'default'})
    useDevice('Android')
    await openWithOffer()
    expect([line(), setting()]).toEqual([null, expect.anything()])
    const {declineMessagePush} = await import('./messagePush')
    await act(async () => declineMessagePush())
    expect(line()).not.toBeNull()
  })
})

describe('on an iPhone', () => {
  beforeEach(() => useDevice('iPhone'))

  it('says how, until that’s answered, and in Settings always', async () => {
    await open()
    expect(line()?.textContent).toMatch(/Share.*Add to Home Screen/)
    await press(line(), 'OK')
    await open()
    expect([line(), setting()?.textContent]).toEqual([null, expect.stringMatching(/Share.*Add to Home Screen/)])
    expect(setting()?.querySelector('button')).toBeNull()
  })

  it('says nothing in the installed app', async () => {
    isInstalled = true
    await open()
    expect(page.textContent).toBe('')
  })
})
