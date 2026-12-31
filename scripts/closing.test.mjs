// @vitest-environment node
// Taking notifications down on Android, where Chrome can delete what it knows of one and leave it on the screen (public/sw/closing.js).
import {readFileSync} from 'node:fs'
import {afterEach, beforeEach, expect, it, vi} from 'vitest'

beforeEach(() => void vi.useFakeTimers({now: 1_000_000}))
afterEach(() => void vi.useRealTimers())

/** Chrome's own list, and what Android has on the screen. `knows` is what Chrome has shown since it was started: it takes only those down. As in the
 *  browser, what's in a notification are getters. */
const phone = ({agent = 'Android', arrivesAfter = 300} = {}) => {
  const [list, screen, knows, sounds] = [new Map(), new Map(), new Set(), []]
  class One {
    #is
    constructor(is) { this.#is = is }
    get tag() { return this.#is.tag }
    get title() { return this.#is.title }
    get body() { return this.#is.body }
    get data() { return this.#is.data }
    get timestamp() { return this.#is.timestamp }
    close() {
      if (list.get(this.tag) === this) list.delete(this.tag)
      if (knows.delete(this.tag)) screen.delete(this.tag)
    }
  }
  const registration = {
    showNotification: async (title, {tag, body, data, silent}) => {
      list.set(tag, new One({tag, title, body, data, timestamp: Date.now()}))
      knows.add(tag)
      sounds.push(!silent)
      setTimeout(() => screen.set(tag, [title, body]), arrivesAfter)
    },
    getNotifications: async ({tag} = {}) => [...list.values()].filter(one => tag === undefined || one.tag === tag),
  }
  const self = {navigator: {userAgent: agent}, registration, notes: {pause: ms => new Promise(resolve => setTimeout(resolve, ms))}}
  new Function('self', readFileSync('public/sw/closing.js', 'utf8'))(self)
  const later = []
  const close = async isBare => self.closing.close(await registration.getNotifications(), work => later.push(work), isBare)
  const show = (tag, title = 'Bob', body = 'Dinner?') => registration.showNotification(title, {tag, body, data: {arrived: '$1'}})
  return {close, show, screen, list, knows, sounds, later}
}
const pass = ms => vi.advanceTimersByTimeAsync(ms)

it('takes down one that Android doesn’t have yet', async () => {
  const {close, show, screen, list} = phone({arrivesAfter: 3000})
  await show('a')
  await close()
  await pass(20_000)
  expect([screen.size, list.size]).toEqual([0, 0])
})

it('takes down one from before Chrome was started anew, without a sound', async () => {
  const {close, show, screen, list, knows, sounds} = phone()
  await show('a')
  await pass(60_000)
  knows.clear()
  await close()
  expect(screen.get('a')).toEqual(['Bob', 'Dinner?'])
  await pass(20_000)
  expect([screen.size, list.size, sounds]).toEqual([0, 0, [true, false]])
})

it('leaves a newer one that has taken its place, and doesn’t begin anew when it’s asked twice', async () => {
  const {close, show, screen, sounds} = phone()
  await show('a')
  await close()
  await close()
  expect(sounds).toHaveLength(2)
  await pass(1000)
  await show('a', 'Bob', 'Hello?')
  await pass(20_000)
  expect(screen.get('a')).toEqual(['Bob', 'Hello?'])
})

it('shows nothing of what says too much, also if it was about to be closed already', async () => {
  const {close, show, screen} = phone()
  await show('a')
  await close()
  await close(true)
  await pass(1000)
  expect(screen.get('a')).toEqual(['achat', ''])
  await pass(20_000)
  expect(screen.size).toBe(0)
})

it('closes at once elsewhere', async () => {
  const {close, show, screen, list, sounds, later} = phone({agent: 'Macintosh'})
  await show('a')
  await pass(1000)
  await close()
  expect([screen.size, list.size, sounds.length, later.length]).toEqual([0, 0, 1, 0])
})
