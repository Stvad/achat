import {act} from 'react'
import {createRoot, type Root} from 'react-dom/client'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {Account, type Turn} from '@/engine/account.testing'
import {EngineError, type Engine} from '@/engine/engine'
import {RecoveryBanner} from '../RecoveryBanner'
import {mayInterrupt} from '../stayOpen'

type CoreEvent = Parameters<Parameters<Engine['onEvent']>[0]>[0]

vi.mock('../context', async original => ({...await original<object>(), useFacet: () => []}))
let root: Root
let page: HTMLElement
beforeEach(() => vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true))
afterEach(async () => {
  await act(async () => root.unmount())
  page.remove()
  vi.unstubAllGlobals()
  localStorage.clear()
})

const press = (name: string) => act(async () => [...page.querySelectorAll('button')].find(({textContent}) => textContent === name)!.click())
const shows = (text: string) => vi.waitFor(async () => {
  await act(async () => {})
  expect(page.textContent).toContain(text)
})

/** Where another app made a new backup and kept its key, up to the question about it. */
const askedAboutBackup = (turn?: Turn) => unlocked({says: 'it doesn’t open the backup', change: account => { account.backup = {} }, turn})

const unlocked = async ({says, change, turn}: {says: string; change: (account: Account) => void; turn?: Turn}) => {
  const account = new Account()
  vi.stubGlobal('fetch', account.fetch)
  const key = await account.setUpElsewhere()
  change(account)
  const {me} = account.device(async call => {
    await turn?.(call)
    if (call === 'see backup answered' && account.isBackupOff) await say(true) // for a moment
  })
  let tell: (event: CoreEvent) => void = () => {}
  const say = (backup: boolean, holdsKeys = true) => act(async () => tell({type: 'encryption_status', status: {verification: holdsKeys ? 'verified' : 'unverified', recovery: 'incomplete', cross_signing_ready: holdsKeys, backup_unlocked: backup}} as CoreEvent))
  Object.assign(me.engine, {onEvent: (listener: typeof tell) => { tell = listener; return () => {} }})
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
  await act(async () => root.render(<RecoveryBanner me={me} />))
  await say(false, false)
  await press('Enter recovery key')
  const box = page.querySelector('input')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(box, key)
    box.dispatchEvent(new Event('input', {bubbles: true}))
  })
  await press('Unlock')
  await shows(says)
  return {account, key, say}
}

it('leaves the backup alone for whoever doesn’t choose, and forgets the key', async () => {
  const {account} = await askedAboutBackup()
  const {backup} = account
  expect(mayInterrupt(), 'the question would be lost').toBe(false)
  await press('Not now')
  expect(page.querySelector('input')!.value).toBe('')
  expect(mayInterrupt()).toBe(true)
  expect(account.backup).toBe(backup)
})

it('stays until the new backup is finished, and shows what went wrong', async () => {
  let isBroken = true
  const {account, key, say} = await askedAboutBackup(async call => {
    if (call === 'store' && isBroken) throw new Error('no connection')
  })
  await press('Make a new backup')
  await say(true) // the engine has a backup now, but the recovery key doesn't open it yet
  await shows('no connection')
  isBroken = false
  await press('Make a new backup')
  await vi.waitFor(async () => {
    await act(async () => {})
    expect(page.textContent).toBe('')
  })
  expect(account.opens(key)).toBe(true)
})

it('asks about a backup that another app turned off, though it opens for a moment', async () => {
  const {account, say} = await unlocked({says: 'turned off the backup', change: account => { account.isBackupOff = true }})
  await say(false)
  await press('Turn it on')
  await vi.waitFor(() => expect(account.isBackupOff).toBe(false))
})

it('says when there’s no backup at all, and makes one', async () => {
  const {account, key} = await unlocked({says: 'your account has no backup', change: account => { account.backup = null }})
  await press('Make a new backup')
  await vi.waitFor(() => expect(account.opens(key)).toBe(true))
})

it('says nothing about the backup when a request failed, and takes the key again', async () => {
  let isBroken = true
  const {account} = await unlocked({says: 'Check your connection and try again', change: () => {}, turn: async call => {
    if (call === 'see the backup key' && isBroken) throw new EngineError('recover', '{"code":"unavailable"}')
  }})
  const {backup} = account
  expect([...page.querySelectorAll('button')].map(({textContent}) => textContent)).toEqual(['Unlock'])
  isBroken = false
  await press('Unlock')
  await vi.waitFor(async () => {
    await act(async () => {})
    expect(page.querySelector('input')!.value).toBe('')
  })
  expect(account.backup).toBe(backup)
})

it('can be put off when only the backup is missing, also from the open form, until that is solved', async () => {
  const {say} = await askedAboutBackup()
  await say(false)
  await press('Not now')
  await press('Later')
  expect(page.textContent).toBe('')
  await say(true)
  vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
  await say(false)
  expect(page.textContent, 'the backup may still come').toBe('Connecting to the backup of your messages…')
  await act(async () => vi.advanceTimersByTime(5000))
  vi.useRealTimers()
  expect(page.textContent).toContain('This device is verified, but not connected to the backup')
  await press('Later')
  expect(page.textContent).toBe('')
})

it('can’t be put off on a device without any keys', async () => {
  const {me} = new Account().device()
  const status = async () => ({verification: 'unverified', recovery: 'incomplete', cross_signing_ready: false, backup_unlocked: false})
  Object.assign(me, {engine: {onEvent: () => () => {}, rpc: {encryption: {status}}}})
  page = document.body.appendChild(document.createElement('div'))
  root = createRoot(page)
  await act(async () => root.render(<RecoveryBanner me={me} />))
  await shows('Unlock your encrypted history on this device.')
  expect(page.textContent).not.toContain('Later')
})

describe('during a tap', () => {
  const finger = (type: string) => act(async () => void window.dispatchEvent(new Event(type)))
  /** However slow this computer is, the tap lasts until it's ended. */
  const touch = async () => {
    vi.useFakeTimers({toFake: ['setTimeout', 'clearTimeout']})
    await finger('pointerdown')
  }
  const isDone = () => vi.waitFor(async () => {
    await act(async () => {})
    expect(mayInterrupt()).toBe(true)
  }, {interval: 1})
  afterEach(async () => {
    await finger('pointercancel')
    vi.useRealTimers()
  })

  it('stays, or the list below would move under the finger', async () => {
    const last = Promise.withResolvers<void>()
    const {say} = await unlocked({says: 'Unlocking…', change: () => {}, turn: async call => {
      if (call === 'see backup answered') await last.promise
    }})
    await say(true)
    await touch()
    last.resolve()
    await isDone()
    expect(page.querySelector('form')).not.toBeNull()
    await finger('pointercancel')
    expect(page.textContent).toBe('')
  })

  it('keeps what it has to ask, though the backup was open for a moment during the press', async () => {
    let isBroken = true
    const last = Promise.withResolvers<void>()
    const {say} = await unlocked({says: 'no connection', change: account => { account.isBackupOff = true }, turn: async call => {
      if (isBroken) throw new Error('no connection')
      if (call === 'see backup answered') await last.promise
    }})
    isBroken = false
    await touch()
    await say(true)
    await press('Unlock')
    await finger('pointercancel')
    await say(false)
    last.resolve()
    vi.useRealTimers()
    await shows('turned off the backup')
  })
})
