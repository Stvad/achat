// What the app leaves for the service worker about rooms (`followRooms` in messageNotifications.tsx), when the storage fails or takes long.
import {beforeEach, expect, it, vi} from 'vitest'
import {createGuard} from '@/app/extensions/guard'
import {bring} from '@/app/extensions/offer'
import {LAKE, pass, pretendBrowser, startFollowing} from './followRooms.testing'
import {declineMessagePush, showInNotifications} from './messagePush'
import {forgetReminderPushes, syncReminderPushes} from './reminderPush'

/** How the next tries at the storage go: each waits for one of these. */
let tries: (() => Promise<void>)[]
/** What was written about rooms, one after the other. */
let written: Record<string, {look?: {show?: string}}>[]
/** The words of reminders that are there now. */
let reminded: string
beforeEach(() => {
  ;[tries, written, reminded] = [[], [], '']
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  return pretendBrowser({kept: {
    match: async (path: string) => {
      if (path === '/me') await tries.shift()?.()
      if (!written.length) return undefined
      return path === '/me' ? Response.json({id: '@me:x'}) : path === '/rooms' ? Response.json(written.at(-1)) : undefined
    },
    put: async (path: string, value: Response) => {
      if (path === '/rooms') written.push(await value.json() as typeof written[number])
      if (path === '/reminded') reminded = await value.text()
    },
  }})
})
const fails = async () => { throw new Error('The browser gave up.') }
const start = async () => {
  const {layers, change} = await startFollowing()
  const guard = createGuard({onlyIn: null, watched: act => act(), tell: () => {}, onSlow: () => {}, onBroken: () => {}})
  return {
    change,
    hide: async () => {
      layers.set('one', {kind: 'person', rooms: null}, bring(({notificationLooksFacet: looks}) => looks.of({id: 'one', look: () => ({show: 'nothing'})}), 'person', guard, () => {}))
      await pass(0)
    },
  }
}

it('tries again with a later change, and not with each', async () => {
  tries = [fails, fails]
  const {change} = await start()
  for (let i = 0; i < 20; i++) await change()
  expect([written.length, tries.length]).toEqual([0, 1])
  await pass(10_000)
  await change()
  expect([written.length, tries.length]).toEqual([0, 0])
  await pass(10_000)
  await change()
  expect(written).toHaveLength(1)
  await pass(10_000)
  await change()
  expect(written, 'nothing new since').toHaveLength(1)
})

it('hears at once of an extension that hides a room, also right after a try that failed', async () => {
  tries = [fails]
  const {hide} = await start()
  await hide()
  expect(written.at(-1)).toMatchObject({[LAKE.id]: {look: {show: 'nothing'}}})
})

it('tries no more if a later try worked while the failing one took long', async () => {
  let giveUp = () => {}
  tries = [() => new Promise((_, reject) => { giveUp = () => reject(new Error('It took too long.')) })]
  const {change} = await start()
  for (const state of ['hidden', 'visible'] as const) { // somebody comes back, and all of it is left anew
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state)
    document.dispatchEvent(new Event('visibilitychange'))
    await pass(50)
  }
  giveUp()
  await pass(0)
  expect(written).toHaveLength(1)
  await pass(20_000)
  await change()
  expect(written).toHaveLength(1)
})

it('leaves the words of a reminder only while no extension hides its chat, also if that could be kept only later', async () => {
  vi.stubGlobal('caches', {delete: async () => false})
  vi.stubGlobal('fetch', async () => Response.json({devices: []}))
  const reminder = {id: 'one', at: 2_000_000, roomId: LAKE.id, eventId: '$e', senderName: 'Bea', text: 'bring the boat', trustIssue: null}
  await syncReminderPushes({id: 'list', revision: 1, reminders: [reminder]}, {session: 'DEVICE1', registeredKeys: async () => []}, '@me:x')
  expect(reminded).toBe('')
  const {hide, change} = await start()
  expect(reminded).toContain('bring the boat')
  declineMessagePush()
  await pass(0)
  reminded = ''
  const registrar = {session: 'DEVICE1', register: async () => {}, unregister: async () => {}, isRegistered: async () => true}
  await showInNotifications(registrar, 'message').catch(() => {})
  await pass(0)
  expect(reminded, 'after they were off').toContain('bring the boat')
  tries = [fails]
  await hide()
  expect(reminded).toContain('bring the boat')
  await pass(10_000)
  await change()
  expect(reminded).toBe('{}')
  vi.stubGlobal('keptForNotifications', {open: async () => ({put: async () => {}})})
  await forgetReminderPushes(() => true)
})
