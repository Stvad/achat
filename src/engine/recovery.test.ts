import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {Account, type Turn} from './account.testing'
import {EngineError} from './engine'
import type {EncryptionStatusView} from './generated/protocol'
import {confirmKeySaved, createRecoveryKey, finishStartingOver, replaceRecoveryKey, startOver, toEncryptionStatus, turnOnBackup, unlockWithRecoveryKey, WrongPassword} from './recovery'
import {isKeyUnsaved, noteUnsavedKey} from './unsavedKey'
import {signingKeys} from './status.testing'

const ME = '@me:x'
afterEach(() => {
  localStorage.clear()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

const newAccount = () => {
  const account = new Account()
  vi.stubGlobal('fetch', account.fetch)
  return account
}
/** One that another app set up, and this device unlocked. */
const completeAccount = async () => {
  const account = newAccount()
  const key = await account.setUpElsewhere()
  const device = account.device()
  await unlockWithRecoveryKey(device.me, key)
  device.calls.length = 0
  return {account, key, ...device}
}

const status = (over: Partial<EncryptionStatusView>) =>
  toEncryptionStatus({verification: 'verified', recovery: 'enabled', signing_keys: signingKeys(true), backup_unlocked: true, ...over} as EncryptionStatusView)

describe('what the engine’s status means', () => {
  it('is ready only when the device is verified and can read the backup', () => {
    expect(status({})).toBe('ready')
    expect(status({backup_unlocked: false, signing_keys: signingKeys(false), recovery: 'incomplete'})).toBe('locked')
    expect(status({verification: 'unverified'})).toBe('locked')
    expect(status({verification: 'unverified', backup_unlocked: false, recovery: 'incomplete'})).toBe('locked')
  })

  it('tells a device that only can’t open the backup from one that needs all keys', () => {
    expect(status({backup_unlocked: false, recovery: 'incomplete'})).toBe('unopened')
    expect(status({backup_unlocked: false})).toBe('unopened')
  })

  it('tells an account without keys from one whose keys are elsewhere', () => {
    expect(status({verification: 'unknown', recovery: 'disabled', signing_keys: signingKeys(false)})).toBe('new')
    expect(status({recovery: 'disabled'})).toBe('unfinished')
    expect(status({verification: 'unverified', recovery: 'disabled', signing_keys: signingKeys(false)})).toBe('stranded')
    expect(status({recovery: 'disabled', signing_keys: signingKeys(false)})).toBe('stranded')
  })

  it('says nothing until the engine knows', () => {
    expect(status({verification: 'unknown'})).toBeNull()
    expect(status({verification: 'unverified', recovery: 'unknown'})).toBeNull()
    expect(status({verification: 'unknown', recovery: 'unknown'})).toBeNull()
  })
})

/** Fails at one call: before the server did it, or only its answer is lost. */
const failingAt = (at: string): Turn => async call => {
  if (call === at) throw new Error('no connection')
}
const everything = ({identity, backup, current}: Account) => ({identity, backup, current})
const changes = (calls: string[]) => calls.filter(call => !call.startsWith('see'))

describe('a new recovery key for a new account', () => {
  it('opens the account, and counts as unsaved until they show that they have it', async () => {
    const account = newAccount()
    const {me} = account.device()
    const key = await createRecoveryKey(me)
    expect(account.opens(key)).toBe(true)
    expect(isKeyUnsaved(ME)).toBe(true)
    await confirmKeySaved(me, key)
    expect(isKeyUnsaved(ME)).toBe(false)
  })

  it('is noted as unsaved before there is one, because the app can close at any moment', async () => {
    const {me} = newAccount().device(async call => { if (call === 'upload the identity') expect(isKeyUnsaved(ME)).toBe(true) })
    await createRecoveryKey(me)
    expect.assertions(1)
  })

  it.each([['an identity', {identity: {}}], ['a backup', {backup: {}}], ['a recovery key', {current: 'id'}]])(
    'is never made for an account that has %s, even where the server would allow it', async (_, has) => {
      const account = Object.assign(newAccount(), {replaceable: true}, has)
      const before = everything(account)
      const {me, calls} = account.device()
      await expect(createRecoveryKey(me)).rejects.toThrow('already has encryption keys')
      expect(everything(account)).toEqual(before)
      expect(changes(calls)).toEqual([])
      expect(isKeyUnsaved(ME)).toBe(false)
    })

  it('is never made where there is one already, even on a device that has everything', async () => {
    const {account, key, me, calls} = await completeAccount()
    await expect(createRecoveryKey(me)).rejects.toThrow('already has encryption keys')
    expect([account.opens(key), changes(calls)]).toEqual([true, []])
  })

  it.each(['see identity', 'see backup', 'see recovery key'])('is never made when the server can’t be asked (%s)', async call => {
    const account = newAccount()
    const {me, calls} = account.device(failingAt(call))
    await expect(createRecoveryKey(me)).rejects.toThrow('no connection')
    expect(changes(calls)).toEqual([])
  })

  it.each([
    ['an error', new Response('{}', {status: 500})],
    ['nothing', Response.json({})],
    ['something else', Response.json(null)],
  ])('is never made when the server answers with %s', async (_, response) => {
    const {me, calls} = newAccount().device()
    vi.stubGlobal('fetch', async () => response)
    await expect(createRecoveryKey(me)).rejects.toThrow('didn’t say what your account has')
    expect(changes(calls)).toEqual([])
  })

  describe('while the server doesn’t have this device’s own keys yet', () => {
    beforeEach(() => void vi.useFakeTimers())
    /** `after` as many looks, the server has them. */
    const newDevice = (account: Account, after: number) => {
      let looks = 0
      vi.stubGlobal('fetch', async (...asked: Parameters<Account['fetch']>) => {
        const answer = await account.fetch(...asked)
        return ++looks > after ? answer : Response.json({...await answer.json(), device_keys: {'@me:x': {}}, failures: {}})
      })
      return account.device(undefined, () => looks >= after)
    }

    it('waits for them, as they’re on their way right after signing in', async () => {
      const account = newAccount()
      const {me} = newDevice(account, 3)
      const key = createRecoveryKey(me)
      await vi.advanceTimersByTimeAsync(5000)
      expect(account.opens(await key)).toBe(true)
    })

    it('asks for everything again after that, and leaves alone what another device made meanwhile', async () => {
      const account = newAccount()
      const {me, calls} = newDevice(account, 3)
      const refused = expect(createRecoveryKey(me)).rejects.toThrow('already has encryption keys')
      await vi.advanceTimersByTimeAsync(0)
      account.backup = {}
      await vi.advanceTimersByTimeAsync(5000)
      await refused
      expect(changes(calls)).toEqual([])
    })

    it('doesn’t wait to start over, because who has left the screen by then doesn’t want that any more', async () => {
      const {me, calls} = newDevice(newAccount(), 1)
      const refused = expect(startOver(me)).rejects.toThrow('didn’t say what your account has')
      await vi.advanceTimersByTimeAsync(0)
      await refused
      await vi.advanceTimersByTimeAsync(60_000)
      expect(changes(calls)).toEqual([])
    })

    const unlockOn = async (after: number, failsFirst = false) => {
      const account = newAccount()
      const key = await createRecoveryKey(account.device().me)
      const {me, calls} = newDevice(account, after)
      const {recoverIdentity} = me.engine.rpc.encryption
      const signed: number[] = []
      me.engine.rpc.encryption.recoverIdentity = async how => {
        signed.push(Date.now())
        return recoverIdentity(how)
      }
      const usual = fetch
      let isFirst = failsFirst
      vi.stubGlobal('fetch', async (...asked: Parameters<typeof fetch>) => {
        if (!isFirst) return usual(...asked)
        isFirst = false
        return Response.json({errcode: 'M_LIMIT_EXCEEDED'}, {status: 429})
      })
      const began = Date.now()
      const unlocked = unlockWithRecoveryKey(me, key)
      await vi.advanceTimersByTimeAsync(0)
      expect(calls, 'the messages are open at once').toContain('see backup')
      await vi.advanceTimersByTimeAsync(60_000)
      expect(await unlocked).toBe('opened')
      return signed.map(at => at - began)
    }

    it.each([false, true])('signs this device again once the server has them, after opening the messages (with a server that refuses a look: %s)', async failsFirst => {
      const [first, second, ...more] = await unlockOn(3, failsFirst)
      expect([first, more]).toEqual([0, []])
      expect(second).toBeGreaterThan(0)
    })

    it('signs it once if the server had them all along, and opens the messages also if they never come', async () => {
      expect(await unlockOn(0)).toEqual([0])
      expect(await unlockOn(Infinity)).toEqual([0])
    })

    it('stays unlocked if signing this device again fails, as after somebody made another recovery key meanwhile', async () => {
      const warned = vi.spyOn(console, 'warn').mockImplementation(() => {})
      const account = newAccount()
      const key = await createRecoveryKey(account.device().me)
      const {me} = newDevice(account, 3)
      const unlocked = unlockWithRecoveryKey(me, key)
      await vi.advanceTimersByTimeAsync(0)
      await account.replaceKeyElsewhere()
      await vi.advanceTimersByTimeAsync(60_000)
      expect(await unlocked).toBe('opened')
      expect(warned).toHaveBeenCalledOnce()
      warned.mockRestore()
    })

    it('makes nothing if they never come', async () => {
      const {me, calls} = newDevice(newAccount(), Infinity)
      const refused = expect(createRecoveryKey(me)).rejects.toThrow('didn’t say what your account has')
      await vi.advanceTimersByTimeAsync(60_000)
      await refused
      expect(changes(calls)).toEqual([])
    })
  })

  it('leaves the keys alone that another device made since we looked', async () => {
    const account = newAccount()
    const {me} = account.device(async call => { if (call === 'upload the identity') await account.setUpElsewhere() })
    await expect(createRecoveryKey(me)).rejects.toThrow('already has encryption keys')
    expect(account.current).toBe('id1')
    await expect(finishStartingOver(me, 'right')).rejects.toThrow('unavailable') // nothing is left waiting
  })

  it.each(['delete the backups', 'look for a backup', 'create the backup', 'store', 'switch the recovery key'])('can be finished on this device when it stopped at: %s', async call => {
    const account = newAccount()
    let turn = failingAt(call)
    const {me} = account.device(name => turn(name))
    await expect(createRecoveryKey(me)).rejects.toThrow('no connection')
    const {identity} = account
    turn = async () => {}
    expect(account.opens(await createRecoveryKey(me))).toBe(true)
    expect(account.identity).toBe(identity)
  })
})

describe('a key counts as saved only if it opens the account now', () => {
  it('not when another device took over the account at the same moment', async () => {
    const account = newAccount()
    const {me} = account.device()
    const key = await createRecoveryKey(me)
    await account.setUpElsewhere()
    await expect(confirmKeySaved(me, key)).rejects.toThrow('doesn’t open')
    expect(isKeyUnsaved(ME)).toBe(true)
  })

  it('not when another device made a newer one meanwhile', async () => {
    const {account, me} = await completeAccount()
    const key = await replaceRecoveryKey(me)
    const newer = await account.replaceKeyElsewhere()
    await expect(confirmKeySaved(me, key)).rejects.toThrow('doesn’t open')
    await confirmKeySaved(me, newer)
  })

  it.each(['identity', 'backup'] as const)('not when only the %s was replaced elsewhere, which this device hasn’t heard', async part => {
    const {account, me} = await completeAccount()
    const key = await replaceRecoveryKey(me)
    account[part] = {}
    await expect(confirmKeySaved(me, key)).rejects.toThrow('doesn’t open')
  })

  it.each(['identity', 'backup'] as const)('not when the account doesn’t keep the %s for it', async kind => {
    const {account, me} = await completeAccount()
    const key = await replaceRecoveryKey(me)
    account.secrets[kind] = {} // as when two devices write it at once
    await expect(confirmKeySaved(me, key)).rejects.toThrow('doesn’t open')
  })

  it('not when that can’t be told', async () => {
    const account = newAccount()
    let turn: Turn = async () => {}
    const {me} = account.device(call => turn(call))
    const key = await createRecoveryKey(me)
    turn = failingAt('see secrets')
    await expect(confirmKeySaved(me, key)).rejects.toThrow('no connection')
    expect(isKeyUnsaved(ME)).toBe(true)
  })
})

describe('replacing the recovery key', () => {
  it('keeps the account’s keys', async () => {
    const {account, key: old, me} = await completeAccount()
    const {identity, backup} = account
    const key = await replaceRecoveryKey(me)
    expect([account.identity, account.backup]).toEqual([identity, backup])
    expect([account.opens(key), account.opens(old)]).toEqual([true, false])
    expect(isKeyUnsaved(ME)).toBe(true)
  })

  it('needs a device that has all of them', async () => {
    const {account} = await completeAccount()
    const {me, calls} = account.device()
    await expect(replaceRecoveryKey(me)).rejects.toThrow('doesn’t have all')
    expect(changes(calls)).toEqual([])
  })

  it.each(['identity', 'backup'] as const)('refuses on a device that hasn’t heard that another replaced the %s', async part => {
    const {account, me, calls} = await completeAccount()
    account[part] = {}
    await expect(replaceRecoveryKey(me)).rejects.toThrow('doesn’t have all')
    expect(changes(calls)).toEqual([])
  })

  it.each([{verification: 'unverified'}, {signing_keys: {...signingKeys(true), user_signing: false}}])('refuses on a device that holds only part of the identity: %o', async part => {
    const {me, calls} = await completeAccount()
    const {encryption} = me.engine.rpc
    const status = await encryption.status()
    Object.assign(encryption, {status: async () => ({...status, ...part})})
    await expect(replaceRecoveryKey(me)).rejects.toThrow('doesn’t have all')
    expect(changes(calls)).toEqual([])
  })

  it('makes a new backup too, if another app deleted the one there was', async () => {
    const {account, me} = await completeAccount()
    ;[account.backup, account.current] = [null, null]
    expect(account.opens(await createRecoveryKey(me))).toBe(true)
  })
})

describe('unlocking where the key doesn’t open the backup', () => {
  /** Another app made a new backup and kept its key to itself. */
  const withBackupFromElsewhere = async () => {
    const account = newAccount()
    const key = await account.setUpElsewhere()
    const backup = account.backup = {}
    return {account, key, backup}
  }

  it('says so and leaves the backup alone', async () => {
    const {account, key, backup} = await withBackupFromElsewhere()
    const {me, calls} = account.device()
    noteUnsavedKey(ME)
    expect(await unlockWithRecoveryKey(me, key)).toBe('closed')
    expect(isKeyUnsaved(ME)).toBe(true)
    expect(account.backup).toBe(backup)
    expect(changes(calls)).toEqual([])
  })

  it('asks nothing when only a request failed', async () => {
    const account = newAccount()
    const key = await account.setUpElsewhere()
    noteUnsavedKey(ME)
    await expect(unlockWithRecoveryKey(account.device(failingAt('see the backup key')).me, key)).rejects.toThrow()
    await expect(unlockWithRecoveryKey(account.device(failingAt('see backup')).me, key)).rejects.toThrow()
    expect(isKeyUnsaved(ME)).toBe(true)
  })

  it('makes a new one only when told to, which the same key opens', async () => {
    const {account, key, backup} = await withBackupFromElsewhere()
    const [opened] = Object.values(account.secrets.backup)
    const {me} = account.device()
    await turnOnBackup(me, key)
    expect(account.backup).not.toBe(backup)
    expect(account.keptAside, 'the key may still open an older one').toEqual(new Set([opened]))
    expect(account.opens(key)).toBe(true)
    expect(isKeyUnsaved(ME)).toBe(false)
  })

  it('makes none if the present one opens after all', async () => {
    const account = newAccount()
    const key = await account.setUpElsewhere()
    const {backup} = account
    await turnOnBackup(account.device().me, key)
    expect(account.backup).toBe(backup)
  })

  it('counts the key as unsaved while it may not open the new backup', async () => {
    const {account, key} = await withBackupFromElsewhere()
    const {me} = account.device(failingAt('store'))
    await expect(turnOnBackup(me, key)).rejects.toThrow()
    expect(account.opens(key)).toBe(false)
    expect(isKeyUnsaved(ME)).toBe(true)
  })

  it('finishes at the next try, with the backup it has made', async () => {
    const {account, key} = await withBackupFromElsewhere()
    let isBroken = true
    const {me} = account.device(call => (isBroken ? failingAt('store')(call) : Promise.resolve()))
    await expect(turnOnBackup(me, key)).rejects.toThrow()
    const {backup} = account
    isBroken = false
    await turnOnBackup(me, key)
    expect(account.backup).toBe(backup)
    expect(account.opens(key)).toBe(true)
    expect(isKeyUnsaved(ME)).toBe(false)
  })

  it('doesn’t call it done when another device made a newer one meanwhile', async () => {
    vi.useFakeTimers({toFake: ['setTimeout']}).setTimerTickMode('nextTimerAsync')
    const {account, key} = await withBackupFromElsewhere()
    const {me} = account.device(async call => { if (call === 'store answered') account.backup = {} })
    await expect(turnOnBackup(me, key)).rejects.toThrow('isn’t on yet')
  })

  it('gets to a key that opens the backup, although two devices turned it on at once', async () => {
    vi.useFakeTimers({toFake: ['setTimeout']})
    const {account, key} = await withBackupFromElsewhere()
    let letGo = () => {}
    const second = account.device()
    // The first is about to store the key of its backup, when the second makes a newer one and stores that one's.
    const first = account.device(call => (call === 'store' ? new Promise(resolve => (letGo = resolve)) : Promise.resolve()))
    const both = [turnOnBackup(first.me, key)]
    await vi.waitFor(() => expect(first.calls).toContain('store'))
    const {recoverIdentity} = second.me.engine.rpc.encryption
    second.me.engine.rpc.encryption.recoverIdentity = async how => {
      await recoverIdentity(how)
      letGo()
      return new Promise(resolve => setImmediate(() => resolve(null)))
    }
    both.push(turnOnBackup(second.me, key))
    await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0))
    await vi.runAllTimersAsync()
    await Promise.all(both)
    expect(account.opens(key)).toBe(true)
  })

  it('makes another backup when the device whose backup replaced this one’s never finished', async () => {
    vi.useFakeTimers({toFake: ['setTimeout']})
    const {account, key} = await withBackupFromElsewhere()
    let theirs: object | undefined
    const {me} = account.device(async call => { if (call === 'create the backup answered') theirs ??= account.backup = {} })
    const done = turnOnBackup(me, key)
    await vi.waitFor(() => expect(vi.getTimerCount()).toBeGreaterThan(0))
    await vi.runAllTimersAsync()
    await done
    expect(account.backup).not.toBe(theirs)
    expect(account.opens(key)).toBe(true)
    expect(isKeyUnsaved(ME)).toBe(false)
  })

  it.each(['its answer got lost', 'the next look failed'])('counts the key as unsaved when another device’s backup came in between and %s', async how => {
    vi.useFakeTimers({toFake: ['setTimeout']})
    const {account, key} = await withBackupFromElsewhere()
    let isLosing = false
    const {me} = account.device(async call => {
      // Another device makes a newer one, and stores its key before this one stores its own.
      if (call === 'create the backup answered') account.backup = {}
      if (call === 'store answered') {
        isLosing = how === 'the next look failed'
        if (!isLosing) throw new Error('lost')
      } else if (isLosing && call === 'see the backup key') {
        isLosing = false
        throw new Error('lost')
      }
    })
    const failing = expect(turnOnBackup(me, key)).rejects.toThrow('lost')
    await vi.waitFor(() => expect(how === 'its answer got lost' || vi.getTimerCount() > 0).toBe(true))
    await vi.runAllTimersAsync()
    await failing
    expect(account.opens(key)).toBe(false)
    expect(isKeyUnsaved(ME)).toBe(true)
  })

  it('is on although the second look failed once', async () => {
    const {account, key} = await withBackupFromElsewhere()
    let looks = 0
    const {me} = account.device(async call => { if (call === 'see the backup key' && ++looks === 2) throw new Error('lost') })
    await turnOnBackup(me, key)
    expect([account.opens(key), isKeyUnsaved(ME)]).toEqual([true, false])
  })

  it('leaves no note behind when it failed before it changed anything', async () => {
    const {account, key} = await withBackupFromElsewhere()
    await expect(turnOnBackup(account.device(failingAt('create the backup')).me, key)).rejects.toThrow()
    expect(isKeyUnsaved(ME)).toBe(false)
  })

  it('says when another app turned the backup off, and turns it on when told to', async () => {
    const account = newAccount()
    const key = await account.setUpElsewhere()
    const {backup} = account
    account.isBackupOff = true
    const {me} = account.device()
    expect(await unlockWithRecoveryKey(me, key)).toBe('off')
    expect(account.isBackupOff).toBe(true)
    await turnOnBackup(me, key)
    expect(account).toMatchObject({isBackupOff: false, backup})
  })

  it('says when there’s no backup at all', async () => {
    const account = newAccount()
    const key = await account.setUpElsewhere()
    account.backup = null
    expect(await unlockWithRecoveryKey(account.device().me, key)).toBe('none')
  })
})

it('forgets that a key wasn’t saved once they unlock with one, but not after a wrong one', async () => {
  const {account, key, me} = await completeAccount()
  noteUnsavedKey(ME)
  await expect(unlockWithRecoveryKey(me, 'wrong')).rejects.toThrow('doesn’t match')
  expect(isKeyUnsaved(ME)).toBe(true)
  await unlockWithRecoveryKey(account.device().me, ` ${key} `)
  expect(isKeyUnsaved(ME)).toBe(false)
})

it.each([['unlocks this device', unlockWithRecoveryKey], ['turns on the backup', turnOnBackup]] as const)('goes on calling a recovery key unsaved that %s and doesn’t open the reminders', async (_, act) => {
  const account = newAccount()
  const key = await account.setUpElsewhere()
  const {me} = account.device()
  const {data} = me.engine.rpc.account
  let isThere = false
  me.engine.rpc.account.data = (async (of: {event_type: string}) => of.event_type === 'dev.zirco.msc4483.account_data.key' && !isThere ? {encrypted: {another: {}}} : data(of)) as typeof data
  noteUnsavedKey(ME)
  await act(me, key)
  expect(isKeyUnsaved(ME)).toBe(true)
  isThere = true
  await act(me, key)
  expect(isKeyUnsaved(ME)).toBe(false)
})

it.each([[1, false], [2, true]])('asks once more whether a recovery key opens the reminders, and calls it unsaved if nobody can say: %i lost', async (lost, isUnsaved) => {
  const account = newAccount()
  const key = await account.setUpElsewhere()
  const {me} = account.device()
  const {data} = me.engine.rpc.account
  me.engine.rpc.account.data = (async (of: {event_type: string}) => {
    if (of.event_type === 'dev.zirco.msc4483.account_data.key' && lost-- > 0) throw new TypeError('lost')
    return data(of)
  }) as typeof data
  noteUnsavedKey(ME)
  expect(await unlockWithRecoveryKey(me, key)).toBe('opened')
  expect(isKeyUnsaved(ME)).toBe(isUnsaved)
})

it('keeps the note about an unsaved key to the person it’s about', () => {
  noteUnsavedKey('@you:x')
  expect(isKeyUnsaved(ME)).toBe(false)
})

describe('starting over', () => {
  it('changes nothing until the server accepted the password', async () => {
    const {account} = await completeAccount()
    const before = everything(account)
    const {me} = account.device()
    expect(await startOver(me)).toEqual({step: 'password'})
    await expect(finishStartingOver(me, 'wrong')).rejects.toBeInstanceOf(WrongPassword)
    expect(everything(account)).toEqual(before)
    expect(isKeyUnsaved(ME), 'the key they have still works').toBe(false)
    expect(account.opens(await finishStartingOver(me, 'right'))).toBe(true)
    expect(isKeyUnsaved(ME)).toBe(true)
  })

  it('deletes nothing where everything is still on this device', async () => {
    const {account, me} = await completeAccount()
    const {identity, backup} = account
    account.replaceable = true
    const outcome = await startOver(me)
    expect(outcome.step === 'done' && account.opens(outcome.recovery_key)).toBe(true)
    expect([account.identity, account.backup]).toEqual([identity, backup])
  })

  it('gets out of a set-up whose answer never arrived', async () => {
    const account = newAccount()
    let turn = failingAt('upload the identity answered')
    const {me} = account.device(call => turn(call))
    await expect(createRecoveryKey(me)).rejects.toThrow('no connection')
    turn = async () => {}
    await expect(createRecoveryKey(me)).rejects.toThrow('already has')
    await startOver(me)
    expect(account.opens(await finishStartingOver(me, 'right'))).toBe(true)
  })

  it.each(['delete the backups answered', 'create the backup', 'switch the recovery key'])('goes on when tried again after it stopped at: %s', async call => {
    const {account} = await completeAccount()
    let turn: Turn = async () => {}
    const {me} = account.device(name => turn(name))
    await startOver(me)
    turn = failingAt(call)
    await expect(finishStartingOver(me, 'right')).rejects.toThrow('no connection')
    turn = async () => {}
    const {identity} = account
    const outcome = await startOver(me)
    expect(outcome.step === 'done' && account.opens(outcome.recovery_key)).toBe(true)
    expect(account.identity).toBe(identity)
  })

  it('takes no refusal of a firewall for a wrong password: part of it can have happened, so the new key still counts as unsaved', async () => {
    const {account} = await completeAccount()
    let turn: Turn = async () => {}
    const {me} = account.device(name => turn(name))
    await startOver(me)
    const http = {status: 403, errcode: null, message: null, body: 'Blocked', url: null}
    turn = async name => { if (name === 'create the backup') throw new EngineError('continue', JSON.stringify({code: 'denied', report: {frames: [], http}})) }
    await expect(finishStartingOver(me, 'right')).rejects.not.toBeInstanceOf(WrongPassword)
    expect(isKeyUnsaved(ME)).toBe(true)
  })

  it.each(['javascript:alert(1)', 'http://account.example/'])('opens only a secure page to approve it on, not %s', async url => {
    const cancelIdentityReset = vi.fn(async () => null)
    const {me} = newAccount().device()
    Object.assign(me.engine.rpc.encryption, {resetIdentity: async () => ({step: 'approve', url}), cancelIdentityReset})
    await expect(startOver(me)).rejects.toThrow('where to approve')
    expect(cancelIdentityReset).toHaveBeenCalledOnce()
  })
})
