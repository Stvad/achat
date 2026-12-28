import {afterEach, beforeEach, expect, it, vi} from 'vitest'
import {askPermission, exclusively, newSubscription, onSubscriptionReplaced, pushManager} from './pushSubscription'
import {noPushService, whatWentWrong} from './pushTrouble'

const PUSH_SERVICE_ERROR = 'Registration failed - push service error'
const aborted = () => new DOMException(PUSH_SERVICE_ERROR, 'AbortError')
const subscription = {} as PushSubscription
const subscribe = vi.fn<PushManager['subscribe']>()
const manager = {subscribe} as unknown as PushManager
let answer: () => Promise<Response>

/** The browser that somebody has. */
const use = (userAgent: string, {touch = 0, brands = [] as string[], brave = false} = {}) =>
  vi.stubGlobal('navigator', {userAgent, platform: '', maxTouchPoints: touch, userAgentData: {brands: brands.map(brand => ({brand}))}, ...(brave && {brave: {}})})
const ANDROID = 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 Chrome/143.0.0.0 Mobile Safari/537.36'
const IPHONE = 'Mozilla/5.0 (iPhone; CPU iPhone OS 26_0 like Mac OS X) AppleWebKit/605.1.15'
const WINDOWS = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/143.0.0.0 Safari/537.36'

beforeEach(() => {
  vi.useFakeTimers()
  subscribe.mockReset()
  answer = async () => Response.json({publicKey: 'key'})
  vi.stubGlobal('fetch', () => answer())
  use(ANDROID, {touch: 5})
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

/** What people read when it fails. */
const failure = async (attempt = () => newSubscription(manager) as Promise<unknown>) => {
  const failed = attempt().then(() => null, whatWentWrong)
  await seconds(5)
  return (await failed)!
}
const seconds = (count: number) => vi.advanceTimersByTimeAsync(count * 1000)
const later = <T,>(count: number, answer: () => T) => new Promise<T>((resolve, reject) => {
  setTimeout(() => { try { resolve(answer()) } catch (error) { reject(error) } }, count * 1000)
})
const fails = () => { throw aborted() }

it('tries once more by itself after a moment, and says nothing if that works', async () => {
  const replaced = vi.fn()
  const stop = onSubscriptionReplaced(replaced)
  subscribe.mockRejectedValueOnce(aborted()).mockResolvedValueOnce(subscription)
  const made = newSubscription(manager)
  await seconds(1)
  expect(subscribe).toHaveBeenCalledTimes(1)
  await seconds(1)
  expect(await made).toBe(subscription)
  expect([subscribe.mock.calls.length, replaced.mock.calls.length]).toEqual([2, 1])
  stop()
})

it('says what helps if it fails twice, with the browser’s words and the time it took apart', async () => {
  subscribe.mockImplementation(async () => fails())
  const {words, steps, careful, raw} = await failure()
  expect(subscribe).toHaveBeenCalledTimes(2)
  expect(words).toMatch(/^You did nothing wrong/)
  expect(steps).toEqual([expect.stringMatching(/VPN.*private DNS.*mobile data/), expect.stringContaining('Restart'), expect.stringContaining('Google Play services')])
  expect(careful).toContain('don’t delete achat')
  expect([words, ...steps!, careful].join()).not.toContain('Registration')
  expect(raw).toBe(`AbortError: ${PUSH_SERVICE_ERROR} (after 2 s)`)
})

it('doesn’t make people wait for a second try after a slow one', async () => {
  subscribe.mockImplementation(() => later(30, fails))
  const failed = newSubscription(manager).catch(whatWentWrong)
  await seconds(30)
  expect(await failed).toMatchObject({raw: `AbortError: ${PUSH_SERVICE_ERROR} (after 30 s)`})
  await seconds(100)
  expect(subscribe).toHaveBeenCalledTimes(1)
})

it('lets others have their turn if the browser doesn’t answer, and tells of a subscription that still comes', async () => {
  const [next, replaced] = [vi.fn(async () => {}), vi.fn()]
  const stop = onSubscriptionReplaced(replaced)
  subscribe.mockImplementation(() => later(60, () => subscription))
  const failed = exclusively(() => newSubscription(manager)).catch(whatWentWrong)
  void exclusively(next)
  await seconds(39)
  expect(next).not.toHaveBeenCalled()
  await seconds(1)
  expect(await failed).toMatchObject({raw: expect.stringContaining('after 40 s')})
  expect([next.mock.calls.length, replaced.mock.calls.length]).toEqual([1, 0])
  await seconds(20)
  expect([subscribe.mock.calls.length, replaced.mock.calls.length]).toEqual([1, 1])
  stop()
})

it.each<[string, () => void, 'Brave' | 'Chrome' | 'Android' | 'any']>([
  ['Brave on a computer', () => use(WINDOWS, {brave: true}), 'Brave'],
  ['Brave on a phone, which has no such setting', () => use(ANDROID, {touch: 5, brave: true}), 'Android'],
  ['Brave on a tablet, which says it’s a computer', () => use('Mozilla/5.0 (X11; Linux x86_64) Chrome/143.0.0.0', {touch: 5, brave: true}), 'Android'],
  ['Brave on an iPhone', () => use(IPHONE, {touch: 5, brave: true}), 'any'],
  ['Chrome on a phone', () => use(ANDROID, {touch: 5, brands: ['Chromium', 'Google Chrome']}), 'Android'],
  ['Chrome on a computer', () => use(WINDOWS, {brands: ['Chromium', 'Google Chrome']}), 'any'],
  ['Edge', () => use(WINDOWS, {brands: ['Chromium', 'Microsoft Edge']}), 'Chrome'],
  ['Safari on a Mac', () => use('Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/26.0 Safari/605.1.15'), 'Chrome'],
  ['an iPhone, where all browsers are Safari inside', () => use(IPHONE, {touch: 5}), 'any'],
])('says what can be done there: %s', (_, open, expected) => {
  open()
  const said = whatWentWrong(noPushService('failed')).steps!.join()
  expect(said.includes('Use Google services for push messaging') ? 'Brave' : said.includes('Play services') ? 'Android' : said.includes('such as Chrome') ? 'Chrome' : 'any').toBe(expected)
})

it('doesn’t ask again where the person or the phone said no', async () => {
  subscribe.mockImplementation(async () => { throw new DOMException('Registration failed - permission denied', 'NotAllowedError') })
  const {words, raw} = await failure()
  expect(subscribe).toHaveBeenCalledTimes(1)
  expect(words).toContain('Notifications are blocked')
  expect(raw).toContain('permission denied')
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
  expect(await failure(askPermission)).toEqual({words: expect.stringContaining(said), raw: undefined})
})

it('has words for what nobody thought of', () => {
  const {words, raw} = whatWentWrong(new Error('push.setPusher: M_UNKNOWN'))
  expect(words).toContain('isn’t your mistake')
  expect([words.includes('setPusher'), raw]).toEqual([false, 'Error: push.setPusher: M_UNKNOWN'])
})

it('says so in plain words while the app isn’t installed yet', async () => {
  vi.stubGlobal('navigator', {serviceWorker: {getRegistration: async () => undefined}})
  expect((await failure(pushManager)).words).toContain('Reload and try again')
})
