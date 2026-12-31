import {toEncryptionStatus} from './recovery'
import {deleteDatabases, StillOpen} from './databases'
import type {Engine} from './engine'
import type {SessionInfo} from './generated/protocol'
import {forgetPendingOAuth} from './oauth'
import {eraseOldVersion, ownersOfOldVersion} from './oldVersion'
import {DATABASE as LOGIN, emptySavedSession} from './savedSession'
import {deleteSearchIndex} from './searchIndex'
import {forgetUnsavedKey, isKeyUnsaved} from './unsavedKey'

/** Every database of the engine starts with this (see STORE_ID in worker.ts). */
const PREFIX = 'achat'
/** Saved from the moment the person chose to erase this device until nothing is left. Its value is
 *  different each time: a tab that was frozen meanwhile must not go on with a later one. */
const ERASING_KEY = 'achat.erasing'
/** Texts that aren't sent yet (src/chat/drafts.ts). */
const DRAFTS = 'achat.draft '
/** The last note whose erasing was finished. */
const ERASED_KEY = 'achat.erased'

const ANSWER_MS = 10_000

const inTime = <T>(work: Promise<T>): Promise<T> =>
  Promise.race([work, new Promise<never>((_, reject) => setTimeout(() => reject(new Error('It took too long.')), ANSWER_MS))])

/** What else to forget, kept outside the engine. Each gets a chance, but can't hold up the rest. After anything it
 *  waited for, it must ask `wanted` before it takes away what a login has: this tab may have been frozen, and what's
 *  there now is the next one's. */
type Forget = (wanted: () => boolean) => Promise<void>
/** `atOnce` can't wait until the server and the engine have answered, or somebody may close achat before that. It's
 *  forgotten once more at the end, because something can have been written since. */
export interface AlsoForget {atOnce: Forget[]; atTheEnd: Forget[]}

export const isErasing = (): boolean => localStorage.getItem(ERASING_KEY) !== null

/** Null if the note can't be saved. Then nothing goes on with it after this page. */
const noteErasing = (): string | null => {
  const note = String(Math.random())
  const save = () => localStorage.setItem(ERASING_KEY, note)
  try {
    try {
      save()
    } catch {
      // It's full. The texts go now anyway, and The rest is needed to end things on servers.
      Object.keys(localStorage).filter(key => key.startsWith(DRAFTS)).forEach(key => localStorage.removeItem(key))
      save()
    }
    return note
  } catch (error) {
    console.warn('It can’t be saved that this device is being erased', error)
    return null
  }
}

/** All is erased, but the browser keeps the empty place of the login open. Nobody can sign in until it lets go: once this tab is closed. */
export class NothingLeft extends Error {}

const isNoted = (note: string | null): boolean => note === null || localStorage.getItem(ERASING_KEY) === note

/** Whether this tab is still the one that may erase. */
type IsMine = () => Promise<boolean>

/** Only while its note is there: after a tab was frozen, the data may be a new login's. */
const erase = async (alsoForget: Forget[], note: string | null, isMine: IsMine): Promise<void> => {
  const wanted = () => isNoted(note)
  // What was too slow to wait for still has to finish.
  let finishedHere = false
  const mayForget = () => finishedHere || wanted()
  const failure = wanted() ? await eraseWhile(wanted, alsoForget.map(forget => () => forget(mayForget))).then(() => null, (error: Error) => error) : null
  if (wanted()) {
    if (failure) throw failure
    finishedHere = true
    localStorage.removeItem(ERASING_KEY)
    if (note !== null) localStorage.setItem(ERASED_KEY, note)
    return
  }
  // Another tab finished it, or Safari lost the note: the process that keeps it also has the databases, and can end over them.
  const isLost = localStorage.getItem(ERASED_KEY) !== note && await isMine()
  if (isLost) noteErasing()
  if (isLost || failure) throw failure ?? new Error('The note that this device is being erased got lost, so some of it may be left.')
}

const eraseWhile = async (wanted: () => boolean, alsoForget: (() => Promise<void>)[]): Promise<void> => {
  forgetPendingOAuth()
  forgetUnsavedKey()
  // Each on its own, so that none can keep another from being deleted.
  const isEmptied = await emptySavedSession(wanted) // before it's to be deleted: after that, nothing can open it
  const results = await Promise.allSettled([deleteDatabases(name => name.startsWith(PREFIX) && wanted()), inTime(deleteSearchIndex(wanted)), eraseOldVersion(),
    ...alsoForget.map(forget => inTime(forget()).catch(error => console.warn('Not everything else was forgotten', error)))])
  const [failure, ...others] = results.flatMap(result => (result.status === 'rejected' ? [result.reason as Error] : []))
  if (!failure) return
  const isAll = !others.length && failure instanceof StillOpen && failure.databases.every(name => name === LOGIN)
  throw isAll && isEmptied ? new NothingLeft(failure.message) : failure
}

/** Returns what waits for its end. That never fails: `erase` does the same again, and says so if it can't. */
const forgetNow = (atOnce: Forget[], note: string | null): Forget => {
  const begun = Promise.allSettled(atOnce.map(forget => forget(() => isNoted(note))))
  return async () => void await begun
}

/** Ends the engine and deletes every login, message and key on this device. Rejects if some may be
 *  left: a new page, where nothing has them open, must then call `finishErasing`. */
export const wipe = async (engine: Engine, {atOnce, atTheEnd}: AlsoForget, isMine: IsMine): Promise<void> => {
  const note = noteErasing()
  const begun = forgetNow(atOnce, note)
  await engine.stop()
  await erase([...atOnce, ...atTheEnd, begun], note, isMine)
}

/** Must come before the engine starts: a login made while this is unfinished would be erased too. */
export const finishErasing = async ({atOnce, atTheEnd}: AlsoForget, isMine: IsMine): Promise<void> => {
  const note = localStorage.getItem(ERASING_KEY)
  if (note !== null) await erase([...atOnce, ...atTheEnd], note, isMine)
}

/** Whose messages and keys from other logins are on this device, the same person's included. Erasing takes
 *  those too. Null if that can't be found out. */
export const otherLogins = async ({rpc}: Engine, own: SessionInfo): Promise<string[] | null> => {
  try {
    const [accounts, old] = await inTime(Promise.all([rpc.session.listAccounts(), ownersOfOldVersion()]))
    return [...new Set([...accounts.filter(({account_id}) => account_id !== own.account_id).map(({user_id}) => user_id), ...old])]
  } catch {
    return null
  }
}

/**
 * What becomes of the encrypted messages when this device signs out.
 * - `nothing-encrypted`: there are none.
 * - `recoverable`: the recovery key brings them back, and this device could make a new one.
 * - `needs-old-key`: the same, but this device can't make another.
 * - `not-uploaded`: all is set up, but the backup lacks keys that are here.
 * - `only-here`: some may have their only key here. Also if that can't be found out.
 */
export type AfterSignOut = 'nothing-encrypted' | 'recoverable' | 'needs-old-key' | 'not-uploaded' | 'only-here'

export const afterSignOut = async ({rpc}: Engine, userId: string): Promise<AfterSignOut> => {
  try {
    const {encryption, backup_uploaded: uploaded, has_encrypted_rooms: encrypted} = await inTime(rpc.encryption.signOutSafety())
    if (!encrypted) return 'nothing-encrypted'
    if (encryption.recovery !== 'enabled' || isKeyUnsaved(userId)) return 'only-here'
    const isReady = toEncryptionStatus(encryption) === 'ready'
    if (uploaded) return isReady ? 'recoverable' : 'needs-old-key'
    return isReady ? 'not-uploaded' : 'only-here'
  } catch {
    return 'only-here'
  }
}

/** Ends every session on the server where possible, then wipes this device's local data. */
export const signOut = async (engine: Engine, {atOnce, atTheEnd}: AlsoForget, isMine: IsMine): Promise<void> => {
  const note = noteErasing() // already here, in case the page closes before the server answers
  const begun = forgetNow(atOnce, note)
  const {session} = engine.rpc
  const failed = (error: unknown) => console.warn('Signing out on the server failed', error)
  await inTime(session.logout()).catch(failed)
  // Signing in again as someone else leaves the earlier account behind.
  for (const {account_id} of await inTime(session.listAccounts()).catch(() => [])) await inTime(session.removeAccount({account_id})).catch(failed)
  await engine.stop()
  await erase([...atOnce, ...atTheEnd, begun], note, isMine)
}
