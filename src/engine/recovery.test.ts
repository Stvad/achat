import {afterEach, describe, expect, it, vi} from 'vitest'
import {Account, type Turn} from './account.testing'
import type {EncryptionStatusView} from './generated/protocol'
import {confirmKeySaved, createRecoveryKey, finishStartingOver, replaceRecoveryKey, startOver, toEncryptionStatus, unlockWithRecoveryKey} from './recovery'
import {isKeyUnsaved, noteUnsavedKey} from './unsavedKey'

const ME = '@me:x'
afterEach(() => localStorage.clear())

const status = (over: Partial<EncryptionStatusView>) =>
  toEncryptionStatus({verification: 'verified', recovery: 'enabled', cross_signing_ready: true, backup_unlocked: true, ...over} as EncryptionStatusView)

describe('what the engine’s status means', () => {
  it('is ready only when the device is verified and can read the backup', () => {
    expect(status({})).toBe('ready')
    expect(status({backup_unlocked: false, recovery: 'incomplete'})).toBe('locked')
    expect(status({verification: 'unverified'})).toBe('locked')
  })

  it('tells an account without keys from one whose keys are elsewhere', () => {
    expect(status({verification: 'unknown', recovery: 'disabled', cross_signing_ready: false})).toBe('new')
    expect(status({recovery: 'disabled'})).toBe('unfinished')
    expect(status({verification: 'unverified', recovery: 'disabled', cross_signing_ready: false})).toBe('stranded')
    expect(status({recovery: 'disabled', cross_signing_ready: false})).toBe('stranded')
  })

  it('says nothing until the engine knows', () => {
    expect(status({verification: 'unknown'})).toBeNull()
    expect(status({verification: 'unverified', recovery: 'unknown'})).toBeNull()
    expect(status({verification: 'unknown', recovery: 'unknown'})).toBeNull()
  })
})

/** Fails at one call: before the server did it, or only its answer is lost. */
const failingAt = (at: string) => async (call: string) => {
  if (call === at) throw new Error('no connection')
}
const everything = ({identity, backup, stored}: Account) => ({identity, backup, stored})

describe('a new recovery key for a new account', () => {
  it('opens the account, and counts as unsaved until they show that they have it', async () => {
    const account = new Account()
    const {engine} = account.device()
    const key = await createRecoveryKey(engine, ME)
    expect(account.opens(key)).toBe(true)
    expect(isKeyUnsaved(ME)).toBe(true)
    await confirmKeySaved(engine, ME)
    expect(isKeyUnsaved(ME)).toBe(false)
  })

  it('is noted as unsaved before there is one, because the app can close at any moment', async () => {
    const {engine} = new Account().device(async call => { if (call === 'upload the identity') expect(isKeyUnsaved(ME)).toBe(true) })
    await createRecoveryKey(engine, ME)
    expect.assertions(1)
  })

  it.each([
    ['an identity', {identity: {}}],
    ['a backup', {backup: {}}],
    ['a recovery key', {stored: {key: 'k', identity: null, backup: null}}],
  ])('is never made for an account that has %s, even where the server would allow it', async (_, has) => {
    const account = Object.assign(new Account(), {replaceable: true}, has)
    const before = everything(account)
    const device = account.device()
    await expect(createRecoveryKey(device.engine, ME)).rejects.toThrow('already has encryption keys')
    expect(everything(account)).toEqual(before)
    expect(device.calls.filter(call => !call.startsWith('see'))).toEqual([])
    expect(isKeyUnsaved(ME)).toBe(false)
  })

  it.each(['see identity', 'see backup', 'see recovery key'])('is never made when the server can’t be asked (%s)', async call => {
    const account = new Account()
    const device = account.device(failingAt(call))
    await expect(createRecoveryKey(device.engine, ME)).rejects.toThrow('no connection')
    expect(device.calls).not.toContain('upload the identity')
    expect(everything(account)).toEqual(everything(new Account()))
  })

  it('leaves the keys alone that another device made since we looked', async () => {
    const account = new Account()
    const other = Account.complete()
    const {engine} = account.device(async call => { if (call === 'upload the identity') Object.assign(account, everything(other)) })
    await expect(createRecoveryKey(engine, ME)).rejects.toThrow('already has encryption keys')
    expect(everything(account)).toEqual(everything(other))
    await expect(finishStartingOver(engine, ME, 'right')).rejects.toThrow('unavailable') // nothing is left waiting
  })

  it('isn’t handed out when another device made the keys at the same moment', async () => {
    const account = new Account()
    const {engine} = account.device(async call => { if (call === 'store answered') Object.assign(account, everything(Account.complete())) })
    await expect(createRecoveryKey(engine, ME)).rejects.toThrow('from there')
  })

  it('isn’t taken for saved when another device replaced it meanwhile, or that can’t be told', async () => {
    const account = new Account()
    let turn: Turn = async () => {}
    const {engine} = account.device(call => turn(call))
    await createRecoveryKey(engine, ME)
    turn = failingAt('see backup')
    await expect(confirmKeySaved(engine, ME)).rejects.toThrow('no connection')
    turn = async () => {}
    Object.assign(account, everything(Account.complete()))
    await expect(confirmKeySaved(engine, ME)).rejects.toThrow('from there')
    expect(isKeyUnsaved(ME)).toBe(true)
  })

  it.each(['delete the backups', 'look for a backup', 'create the backup', 'store'])('can be finished on this device when it stopped at: %s', async call => {
    const account = new Account()
    let turn = failingAt(call)
    const {engine} = account.device(name => turn(name))
    await expect(createRecoveryKey(engine, ME)).rejects.toThrow('no connection')
    const {identity} = account
    turn = async () => {}
    expect(account.opens(await createRecoveryKey(engine, ME))).toBe(true)
    expect(account.identity).toBe(identity)
  })
})

describe('replacing the recovery key', () => {
  it('keeps the account’s keys', async () => {
    const account = Account.complete()
    const {identity, backup} = account
    const {engine} = account.device()
    await unlockWithRecoveryKey(engine, ' from before ')
    const key = await replaceRecoveryKey(engine, ME)
    expect([account.identity, account.backup]).toEqual([identity, backup])
    expect([account.opens(key), account.opens('from before')]).toEqual([true, false])
    expect(isKeyUnsaved(ME)).toBe(true)
  })

  it('needs a device that has all of them', async () => {
    const {engine, calls} = Account.complete().device()
    await expect(replaceRecoveryKey(engine, ME)).rejects.toThrow('doesn’t have all')
    expect(calls).not.toContain('store')
  })

  it.each(['identity', 'backup'] as const)('refuses on a device whose %s was replaced elsewhere', async part => {
    const account = Account.complete()
    const {engine, calls} = account.device()
    await unlockWithRecoveryKey(engine, 'from before')
    account[part] = {}
    await expect(replaceRecoveryKey(engine, ME)).rejects.toThrow('doesn’t have all')
    expect(calls).not.toContain('store')
  })
})

it('forgets that a key wasn’t saved once they unlock with one, but not after a wrong one', async () => {
  const {engine} = Account.complete().device()
  noteUnsavedKey(ME)
  await expect(unlockWithRecoveryKey(engine, 'wrong')).rejects.toThrow('doesn’t match')
  expect(isKeyUnsaved(ME)).toBe(true)
  await unlockWithRecoveryKey(engine, 'from before')
  expect(isKeyUnsaved(ME)).toBe(false)
})

describe('starting over', () => {
  it('changes nothing until the server accepted the password', async () => {
    const account = Account.complete()
    const before = everything(account)
    const {engine} = account.device()
    expect(await startOver(engine, ME)).toEqual({step: 'password'})
    await expect(finishStartingOver(engine, ME, 'wrong')).rejects.toThrow('password isn’t right')
    expect(everything(account)).toEqual(before)
    expect(account.opens(await finishStartingOver(engine, ME, 'right'))).toBe(true)
  })

  it('gets out of a set-up whose answer never arrived', async () => {
    const account = new Account()
    let turn = failingAt('upload the identity answered')
    const {engine} = account.device(call => turn(call))
    await expect(createRecoveryKey(engine, ME)).rejects.toThrow('no connection')
    turn = async () => {}
    await expect(createRecoveryKey(engine, ME)).rejects.toThrow('already has')
    await startOver(engine, ME)
    expect(account.opens(await finishStartingOver(engine, ME, 'right'))).toBe(true)
  })

  it('opens only a secure page to approve it on', async () => {
    const cancelIdentityReset = vi.fn(async () => null)
    const {engine} = new Account().device()
    Object.assign(engine.rpc.encryption, {resetIdentity: async () => ({step: 'approve', url: 'javascript:alert(1)'}), cancelIdentityReset})
    await expect(startOver(engine, ME)).rejects.toThrow('where to approve')
    expect(cancelIdentityReset).toHaveBeenCalledOnce()
  })
})
