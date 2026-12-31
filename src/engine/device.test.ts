import {IDBFactory, IDBObjectStore} from 'fake-indexeddb'
import {afterEach, describe, expect, it, vi} from 'vitest'
import * as device from './device'
import {afterSignOut, isErasing, NothingLeft, otherLogins} from './device'
import type {Engine} from './engine'
import {eraseOldVersion, ownersOfOldVersion} from './oldVersion'
import {deleteSearchIndex} from './searchIndex'
import {isKeyUnsaved, noteUnsavedKey} from './unsavedKey'
import {signingKeys} from './status.testing'

vi.mock('./oldVersion', () => ({eraseOldVersion: vi.fn(), ownersOfOldVersion: vi.fn(async () => [])}))
vi.mock('./searchIndex', () => ({deleteSearchIndex: vi.fn()}))
afterEach(() => {
  vi.unstubAllGlobals()
  vi.useRealTimers()
  localStorage.clear()
})

/** Returns the names of those that get deleted. */
const databasesNamed = (...names: string[]) => {
  const deleted: string[] = []
  vi.stubGlobal('indexedDB', {
    databases: async () => names.map(name => ({name})),
    deleteDatabase: (name: string) => {
      deleted.push(name)
      const request: {onsuccess?: () => void} = {}
      queueMicrotask(() => request.onsuccess?.())
      return request
    },
  })
  return deleted
}
const stopped = {stop: async () => {}} as Engine
const signedIn = (session: object, stop = async () => {}) => ({stop, rpc: {session}}) as unknown as Engine
const never = () => new Promise(() => {})
type Forget = ((wanted: () => boolean) => Promise<void>)[]
/** By default no other tab has taken over. */
const alone = async () => true
const wipe = (engine: Engine, forget: Forget, isMine = alone, atOnce: Forget = []) => device.wipe(engine, {atOnce, atTheEnd: forget}, isMine)
const signOut = (engine: Engine, forget: Forget, isMine = alone, atOnce: Forget = []) => device.signOut(engine, {atOnce, atTheEnd: forget}, isMine)
const finishErasing = (forget: Forget, isMine = alone, atOnce: Forget = []) => device.finishErasing({atOnce, atTheEnd: forget}, isMine)

// In Safari the note is kept by the process that also has the databases, and goes when that ends.
it.each(['ending the engine', 'deleting'])('doesn’t take a note that got lost while %s for the end of erasing', async when => {
  const lose = async () => localStorage.removeItem('achat.erasing')
  databasesNamed('achat-account-a1')
  await expect(wipe({stop: when === 'deleting' ? async () => {} : lose} as Engine, when === 'deleting' ? [lose] : [])).rejects.toThrow('note')
  expect(isErasing()).toBe(true)
  const deleted = databasesNamed('achat-account-a1')
  await finishErasing([])
  expect(deleted).toEqual(['achat-account-a1'])
  expect(isErasing()).toBe(false)
})

it('doesn’t wait forever for a list of databases that never comes, and goes on although the note got lost', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('indexedDB', {databases: never})
  const wiped = expect(wipe(stopped, [async () => localStorage.removeItem('achat.erasing')])).rejects.toThrow('list')
  await vi.advanceTimersByTimeAsync(30_000)
  await wiped
  expect(isErasing()).toBe(true)
})

it('leaves it at that when the tab before this one finished it at the same time', async () => {
  databasesNamed()
  localStorage.setItem('achat.erasing', '1')
  await finishErasing([() => finishErasing([], async () => false)])
  expect(isErasing()).toBe(false)
})

it('leaves it at that when another tab took over and finished', async () => {
  databasesNamed()
  await wipe(stopped, [async () => localStorage.removeItem('achat.erasing')], async () => false)
  expect(isErasing()).toBe(false)
})

it('deletes the engine’s data even when erasing the old version’s fails, and says that it failed', async () => {
  const deleted = databasesNamed('achat-session', 'achat-account-a1')
  localStorage.setItem('achat.oauth-pending', '{}')
  noteUnsavedKey('@me:x')
  vi.mocked(eraseOldVersion).mockRejectedValueOnce(new Error('stuck'))
  await expect(wipe(stopped, [])).rejects.toThrow('stuck')
  expect(deleted).toEqual(['achat-session', 'achat-account-a1'])
  expect(localStorage.getItem('achat.oauth-pending')).toBeNull()
  expect(isKeyUnsaved('@me:x')).toBe(false)
})

describe('when the browser keeps a database open', () => {
  /** With the login in it. Those of `hanging` can't be deleted. */
  const setUp = async (...hanging: string[]) => {
    const databases = new IDBFactory()
    const make = (name: string) => new Promise<void>(resolve => {
      const opening = databases.open(name, 1)
      opening.onupgradeneeded = () => opening.result.createObjectStore('session').put('a login', 'current')
      opening.onsuccess = () => {
        opening.result.close()
        resolve()
      }
    })
    for (const name of ['achat-session', 'achat-account-a1']) await make(name)
    const deleteDatabase = databases.deleteDatabase.bind(databases)
    databases.deleteDatabase = name => (hanging.includes(name) ? {} as IDBOpenDBRequest : deleteDatabase(name))
    vi.stubGlobal('indexedDB', databases)
    vi.useFakeTimers({toFake: ['setTimeout']})
    const failure = wipe(stopped, []).then(() => null, (error: Error) => error)
    for (let i = 0; i < 20; i++) {
      await vi.advanceTimersByTimeAsync(1000)
      await new Promise(resolve => setImmediate(resolve))
    }
    vi.useRealTimers()
    return {databases, failure: await failure}
  }
  const loginsIn = (databases: IDBFactory) => new Promise(resolve => {
    databases.open('achat-session').onsuccess = ({target}) => {
      const {result} = target as IDBOpenDBRequest
      result.transaction('session').objectStore('session').count().onsuccess = event => resolve((event.target as IDBRequest).result)
    }
  })

  it('empties the login all the same, and says that nothing is left', async () => {
    const {databases, failure} = await setUp('achat-session')
    expect(failure).toBeInstanceOf(NothingLeft)
    expect(await loginsIn(databases)).toBe(0)
    expect(isErasing(), 'the next start goes on with it').toBe(true)
  })

  it.each([[['achat-account-a1']], [['achat-session', 'achat-account-a1']]])('doesn’t say so if it’s %s', async hanging => {
    const {failure} = await setUp(...hanging)
    expect(failure).not.toBeInstanceOf(NothingLeft)
    hanging.forEach(name => expect(failure?.message).toContain(name))
  })

  it('doesn’t say so if the login couldn’t be emptied', async () => {
    vi.spyOn(IDBObjectStore.prototype, 'clear').mockImplementation(() => { throw new Error('broken') })
    const {failure} = await setUp('achat-session')
    vi.restoreAllMocks()
    expect(failure).not.toBeInstanceOf(NothingLeft)
    expect(failure?.message).toContain('achat-session')
  })
})

it('says that it failed when the search index may be left, and goes on with it on the next start', async () => {
  databasesNamed()
  vi.mocked(deleteSearchIndex).mockRejectedValueOnce(new Error('still open'))
  await expect(wipe(stopped, [])).rejects.toThrow('still open')
  expect(isErasing()).toBe(true)
  vi.mocked(deleteSearchIndex).mockClear()
  await finishErasing([])
  expect(deleteSearchIndex).toHaveBeenCalledOnce()
  expect(isErasing()).toBe(false)
})

it('lets go of the search index once another tab has finished erasing', async () => {
  databasesNamed()
  let wanted: (() => boolean) | undefined
  vi.mocked(deleteSearchIndex).mockImplementationOnce(async stillWanted => { wanted = stillWanted })
  await wipe(stopped, [async () => expect(wanted!()).toBe(true)])
  expect(wanted!()).toBe(false) // the note is gone now
})

it('tells what is forgotten outside of the engine once another tab has finished erasing', async () => {
  databasesNamed()
  const answers: boolean[] = []
  let may = () => true
  await wipe(stopped, [async wanted => {
    may = wanted
    answers.push(may())
    await finishErasing([]) // in another tab
    answers.push(may())
  }], async () => false)
  expect([...answers, may()]).toEqual([true, false, false])
})

it('lets what takes too long to forget still finish, if this tab did the erasing', async () => {
  vi.useFakeTimers()
  databasesNamed()
  let may: (() => boolean) | undefined
  const wiped = wipe(stopped, [wanted => {
    may = wanted
    return new Promise(() => {})
  }])
  await vi.advanceTimersByTimeAsync(30_000)
  await wiped
  expect([isErasing(), may!()]).toEqual([false, true])
})

it('doesn’t wait forever for the search index', async () => {
  vi.useFakeTimers()
  databasesNamed()
  vi.mocked(deleteSearchIndex).mockImplementationOnce(() => new Promise(() => {}))
  const wiped = expect(wipe(stopped, [])).rejects.toThrow('too long')
  await vi.advanceTimersByTimeAsync(30_000)
  await wiped
})

it('finishes on the next start what it couldn’t erase, and only then', async () => {
  const deleted = databasesNamed('achat-account-a1')
  await finishErasing([])
  expect(deleted).toEqual([])

  vi.mocked(eraseOldVersion).mockRejectedValueOnce(new Error('stuck'))
  await expect(wipe(stopped, [])).rejects.toThrow('stuck')
  deleted.length = 0
  await finishErasing([])
  expect(deleted).toEqual(['achat-account-a1'])
  deleted.length = 0
  await finishErasing([])
  expect(deleted).toEqual([])
})

it('isn’t done before the rest is forgotten too, but doesn’t depend on it', async () => {
  databasesNamed()
  let fail: (error: Error) => void = () => {}
  const wiping = wipe(stopped, [async () => { throw new Error('no cache') }, () => new Promise((_, reject) => { fail = reject })])
  await new Promise(resolve => setTimeout(resolve))
  expect(isErasing()).toBe(true)
  fail(new Error('no push service'))
  await wiping
  expect(isErasing()).toBe(false)
})

it('erases after a sign-out that the server never answers, or that a closed page cuts short', async () => {
  vi.useFakeTimers()
  const deleted = databasesNamed('achat-account-a1')
  const done = signOut(signedIn({logout: never, listAccounts: never}), [])
  expect(isErasing()).toBe(true)
  await vi.advanceTimersByTimeAsync(30_000)
  await done
  expect(deleted).toEqual(['achat-account-a1'])
})

it.each(['signing out', 'erasing'])('has what can’t wait forgotten at once when %s, and goes on whatever comes of that', async how => {
  databasesNamed()
  const done: string[] = []
  const answered = Promise.withResolvers<void>()
  const slow = async () => {
    await answered.promise
    done.push('the server or the engine')
  }
  const atOnce: Forget = [async wanted => void done.push(`at once: ${wanted()}`), async () => { throw new Error('no push service') }]
  const forget: Forget = [async () => void done.push('the rest')]
  const ended = how === 'erasing' ? wipe({stop: slow} as unknown as Engine, forget, alone, atOnce) : signOut(signedIn({logout: slow, listAccounts: async () => []}), forget, alone, atOnce)
  await new Promise(resolve => setTimeout(resolve))
  expect(done).toEqual(['at once: true'])
  answered.resolve()
  await ended
  expect(done).toEqual(['at once: true', 'the server or the engine', 'at once: true', 'the rest'])
})

it.each(['signing out', 'erasing'])('isn’t done with %s before what it began at once is over', async how => {
  databasesNamed()
  const over = Promise.withResolvers<void>()
  const runs = [over.promise, Promise.resolve()]
  const atOnce: Forget = [() => runs.shift()!]
  const ended = how === 'erasing' ? wipe(stopped, [], alone, atOnce) : signOut(signedIn({logout: async () => {}, listAccounts: async () => []}), [], alone, atOnce)
  await new Promise(resolve => setTimeout(resolve))
  expect(isErasing()).toBe(true)
  over.resolve()
  await ended
  expect(isErasing()).toBe(false)
})

it('forgets both what goes at once and the rest when it finishes on the next start', async () => {
  databasesNamed()
  localStorage.setItem('achat.erasing', 'a note')
  const done: string[] = []
  await finishErasing([async () => void done.push('the rest')], alone, [async () => void done.push('at once')])
  expect(done).toEqual(['at once', 'the rest'])
})

it('stops what was to be forgotten at once when another tab has finished erasing', async () => {
  databasesNamed()
  let isWanted = () => true
  const logout = () => finishErasing([])
  await signOut(signedIn({logout, listAccounts: async () => []}), [], async () => false, [async wanted => { isWanted = wanted }])
  expect(isWanted()).toBe(false)
})

it('leaves alone what came after another tab had finished erasing', async () => {
  const deleted = databasesNamed('achat-account-a1')
  // This tab froze while signing out. Another one took over, erased, and signed in again.
  const logout = async () => {
    await finishErasing([])
    deleted.length = 0
  }
  await signOut(signedIn({logout, listAccounts: async () => []}), [], async () => false)
  expect(deleted).toEqual([])
})

it('leaves another tab’s unfinished erasing to go on, so that nothing stays behind', async () => {
  databasesNamed('achat-account-a1')
  // This tab froze while erasing. Another one finished that, signed in, and is now erasing the new login.
  await wipe(stopped, [async () => {
    await finishErasing([])
    void wipe({stop: never} as unknown as Engine, [])
  }], async () => false)
  expect(isErasing()).toBe(true)
})

it('notes that it’s erasing before it ends the engine, and erases even if that can’t be saved', async () => {
  const deleted = databasesNamed('achat-account-a1')
  await wipe({stop: async () => expect(isErasing()).toBe(true)} as unknown as Engine, [])
  expect(deleted).toEqual(['achat-account-a1'])

  vi.stubGlobal('localStorage', {getItem: () => null, removeItem: () => {}, setItem: () => { throw new Error('full') }})
  await wipe(stopped, [])
  expect(deleted).toEqual(['achat-account-a1', 'achat-account-a1'])
})

it('warns about keys that exist only here, and when it can’t tell', async () => {
  const engine = (answer: object | Error) => ({rpc: {encryption: {signOutSafety: async () => {
    if (answer instanceof Error) throw answer
    return answer
  }}}}) as unknown as Engine
  const encryption = {recovery: 'enabled', verification: 'verified', signing_keys: signingKeys(true), backup_unlocked: true}
  const locked = {...encryption, verification: 'unverified', backup_unlocked: false}
  const safe = {encryption, backup_uploaded: true, has_encrypted_rooms: true}
  const after = (answer: object) => afterSignOut(engine(answer), '@me:x')
  expect(await after(safe)).toBe('recoverable')
  expect(await after({...safe, encryption: locked})).toBe('needs-old-key')
  expect(await after({...safe, has_encrypted_rooms: false, backup_uploaded: false})).toBe('nothing-encrypted')
  expect(await after({...safe, backup_uploaded: false})).toBe('not-uploaded')
  expect(await after({...safe, backup_uploaded: false, encryption: locked})).toBe('only-here')
  expect(await after({...safe, encryption: {...encryption, recovery: 'disabled'}})).toBe('only-here')
  expect(await after(new Error('no answer'))).toBe('only-here')
  noteUnsavedKey('@me:x')
  expect(await after(safe)).toBe('only-here')
})

it('names each person once whose keys are here from another login, and doesn’t take silence for nobody', async () => {
  vi.useFakeTimers()
  const own = {account_id: 'a1', user_id: '@me:x'} as never
  const accounts = [own, {account_id: 'a2', user_id: '@ann:x'}, {account_id: 'a3', user_id: '@ann:x'}, {account_id: 'a4', user_id: '@me:x'}]
  vi.mocked(ownersOfOldVersion).mockResolvedValueOnce(['@bob:x'])
  expect(await otherLogins(signedIn({listAccounts: async () => accounts}), own)).toEqual(['@ann:x', '@me:x', '@bob:x'])
  const asked = otherLogins(signedIn({listAccounts: never}), own)
  const safety = afterSignOut({rpc: {encryption: {signOutSafety: never}}} as unknown as Engine, '@me:x')
  await vi.advanceTimersByTimeAsync(30_000)
  expect([await asked, await safety]).toEqual([null, 'only-here'])
})

it('makes room for the note that it’s erasing with texts that aren’t sent, and leaves what is still needed to end things on servers', async () => {
  databasesNamed()
  const {localStorage: real} = globalThis
  const long = 'achat.draft @me:x text !a'
  real.setItem(long, 'long')
  real.setItem('achat.reminder-push', '{}')
  vi.stubGlobal('localStorage', new Proxy(real, {get: (_, name) => name === 'setItem' && real.getItem(long) ? () => { throw new Error('full') } : (...given: string[]) => (real[name as 'getItem'] as (...given: string[]) => unknown)(...given)}))
  let then: unknown
  await wipe(stopped, [async () => { then = [isErasing(), real.getItem(long), real.getItem('achat.reminder-push')] }])
  expect(then).toEqual([true, null, '{}'])
})
