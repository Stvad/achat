import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {askPermission, newSubscription, onSubscriptionReplaced} from './pushSubscription'
import {whatWentWrong} from './pushTrouble'

const PUSH_SERVICE_ERROR = 'Registration failed - push service error'
const aborted = () => new DOMException(PUSH_SERVICE_ERROR, 'AbortError')
const subscription = {unsubscribe: vi.fn(async () => true)} as unknown as PushSubscription
const subscribe = vi.fn<PushManager['subscribe']>()
const getSubscription = vi.fn<PushManager['getSubscription']>()
const manager = {subscribe, getSubscription} as unknown as PushManager
let answer: () => Promise<Response>

/** The browser that somebody has. */
const use = (userAgent: string, {touch = 0, brands = [] as string[], brave = false} = {}) =>
  vi.stubGlobal('navigator', {userAgent, platform: '', maxTouchPoints: touch, userAgentData: {brands: brands.map(brand => ({brand}))}, ...(brave && {brave: {}})})
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/143.0.0.0 Mobile Safari/537.36'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15'
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36'

beforeEach(() => {
  vi.useFakeTimers()
  vi.clearAllMocks()
  subscribe.mockReset()
  getSubscription.mockReset().mockResolvedValue(null)
  answer = async () => Response.json({publicKey: 'key'})
  vi.stubGlobal('fetch', () => answer())
  use(ANDROID, {touch: 5})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** What people read when it fails, with all waiting done. */
const failure = async (attempt = () => newSubscription(manager) as Promise<unknown>) => {
  const failed = attempt().then(() => null, whatWentWrong)
  await vi.runAllTimersAsync()
  return (await failed)!
}

it('tries once more by itself, and says nothing if that works', async () => {
  const replaced = vi.fn()
  const stop = onSubscriptionReplaced(replaced)
  subscribe.mockRejectedValueOnce(aborted()).mockResolvedValueOnce(subscription)
  const made = newSubscription(manager)
  await vi.runAllTimersAsync()
  expect(await made).toBe(subscription)
  expect([subscribe.mock.calls.length, replaced.mock.calls.length]).toEqual([2, 1])
  stop()
})

it('says what helps if the push service can’t be reached twice, with the browser’s words apart', async () => {
  subscribe.mockImplementation(async () => { throw aborted() })
  const {words, raw} = await failure()
  expect(subscribe).toHaveBeenCalledTimes(2)
  expect(words).toMatch(/did nothing wrong.*another network.*try another browser, such as Chrome/)
  expect(words).not.toContain('Registration')
  expect(raw).toContain(PUSH_SERVICE_ERROR)
})

it.each([
  ['Brave on a computer', () => use(WINDOWS, {brave: true}), true],
  ['Brave on a phone, which has no such setting', () => use(ANDROID, {touch: 5, brave: true}), false],
  ['Brave on a tablet, which says it’s a computer', () => use('Mozilla/5.0 (X11; Linux x86_64) Chrome/143.0.0.0', {touch: 5, brave: true}), false],
  ['Brave on an iPhone', () => use(IPHONE, {touch: 5, brave: true}), false],
  ['another browser', () => use(WINDOWS, {brands: ['Chromium', 'Microsoft Edge']}), false],
])('names Brave’s setting only where it is: %s', async (_, open, isNamed) => {
  open()
  subscribe.mockImplementation(async () => { throw aborted() })
  expect((await failure()).words.includes('Use Google services for push messaging')).toBe(isNamed)
})

it.each([
  ['Chrome', () => use(ANDROID, {touch: 5, brands: ['Chromium', 'Google Chrome']})],
  ['an iPhone, where others can’t do more', () => use(IPHONE, {touch: 5})],
])('doesn’t send people to Chrome from %s', async (_, open) => {
  open()
  subscribe.mockImplementation(async () => { throw aborted() })
  const {words} = await failure()
  expect(words).toContain('another network')
  expect(words).not.toContain('Chrome')
})

it('names Chrome to somebody with Safari on a Mac', async () => {
  use('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/26.0 Safari/605.1.15')
  subscribe.mockImplementation(async () => { throw aborted() })
  expect((await failure()).words).toContain('such as Chrome')
})

it('stops waiting for a browser that never answers', async () => {
  subscribe.mockReturnValue(new Promise(() => {}))
  expect((await failure()).words).toContain('another network')
})

it('doesn’t ask again where the person or the phone said no', async () => {
  subscribe.mockImplementation(async () => { throw new DOMException('Registration failed - permission denied', 'NotAllowedError') })
  const {words, raw} = await failure()
  expect(subscribe).toHaveBeenCalledTimes(1)
  expect(words).toContain('Notifications are blocked')
  expect(raw).toContain('permission denied')
})

it('replaces an old subscription with another key', async () => {
  subscribe.mockRejectedValueOnce(new DOMException('A subscription with a different applicationServerKey already exists', 'InvalidStateError')).mockResolvedValueOnce(subscription)
  getSubscription.mockResolvedValue(subscription)
  const made = newSubscription(manager)
  await vi.runAllTimersAsync()
  expect(await made).toBe(subscription)
  expect(subscription.unsubscribe).toHaveBeenCalledTimes(1)
})

it.each([
  ['can’t be reached', async () => { throw new TypeError('Failed to fetch') }, 'Failed to fetch'],
  ['has a fault', async () => new Response('', {status: 503}), '503'],
  ['is a hotel’s page instead', async () => new Response('<html>'), 'JSON'],
])('says so when our server %s', async (_, answers: () => Promise<Response>, said) => {
  answer = answers
  const {words, raw} = await failure()
  expect(words).toMatch(/achat’s server didn’t answer/)
  expect(words).not.toContain(said)
  expect(raw).toContain(said)
  expect(subscribe).not.toHaveBeenCalled()
})

it.each([['denied', 'Notifications are blocked'], ['default', 'choose “Allow”']])('says what to do when the question ends with “%s”', async (permission, said) => {
  vi.stubGlobal('Notification', {requestPermission: async () => permission})
  expect(await failure(askPermission)).toEqual({words: expect.stringContaining(said)})
})

it('has words for what nobody thought of', () => {
  const {words, raw} = whatWentWrong(new Error('push.setPusher: M_UNKNOWN'))
  expect(words).toContain('isn’t your mistake')
  expect([words.includes('setPusher'), raw]).toEqual([false, 'Error: push.setPusher: M_UNKNOWN'])
})
