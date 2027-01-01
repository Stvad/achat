// A recovery key whose making stopped in the middle must not be a dead end.
import {expect, it} from 'vitest'
import {isUpload, keysOf, newAccount, newcomer, stateOf, untilOffered} from './accounts.ts'
import {soon} from './achat.ts'
import {deafen} from './network.ts'
import {PASSWORD} from './shared.ts'

it.each(['the server fails', 'the system ends achat'])('goes on with the same identity when %s after that was made', async how => {
  const {phone, open, achat} = await newAccount()
  const isStuck = Promise.withResolvers<void>()
  phone.network.between = async (request, send) => {
    if (request.method !== 'POST' || !/\/room_keys\/version$/.test(request.url)) return send(request)
    isStuck.resolve()
    return how === 'the server fails' ? Response.json({}, {status: 500}) : new Promise(() => {})
  }
  const making = achat.recovery.createRecoveryKey(achat.me)
  let again = achat
  if (how === 'the server fails') await expect(making).rejects.toThrow()
  else {
    await isStuck.promise
    achat.cutOff()
    again = await open()
  }
  phone.network.between = null
  const {identity, backup} = await keysOf(again)
  expect([identity, backup]).toEqual([expect.any(String), undefined])
  const state = stateOf(again)
  await soon(() => expect(state()).toBe('unfinished'))
  await again.recovery.confirmKeySaved(again.me, await again.recovery.createRecoveryKey(again.me))
  expect(await keysOf(again)).toEqual({identity, backup: expect.any(String), recoveryKey: expect.any(String)})
  await soon(() => expect(state()).toBe('ready'))
})

const isRecoveryKeyAsked = ({method, url}: Request) => method === 'GET' && url.endsWith('/m.secret_storage.default_key')

it('knows that there’s a recovery key, also if an answer from before it was made comes last', async () => {
  const {phone, achat, state} = await newAccount()
  const isMade = Promise.withResolvers<void>()
  const isHeld = Promise.withResolvers<void>()
  let hasBackup = false
  phone.network.between = async (request, send) => {
    if (hasBackup && request.method === 'PUT' && request.url.endsWith('/m.secret_storage.default_key')) await isHeld.promise // the new key
    const answer = await send(request)
    if (request.method === 'POST' && request.url.endsWith('/room_keys/version')) hasBackup = true
    // Nothing waits for the one that the engine asks for because there's a backup now.
    else if (isRecoveryKeyAsked(request) && hasBackup && await answer.clone().text() === '{}') {
      isHeld.resolve()
      await isMade.promise
    }
    return answer
  }
  const key = await achat.recovery.createRecoveryKey(achat.me)
  await soon(() => expect(state()).toBe('ready'))
  isMade.resolve()
  await achat.recovery.confirmKeySaved(achat.me, key) // asks the server several times, so what came late has been dealt with
  expect(state()).toBe('ready')
})

it.each([['which it hasn’t heard', 'ready', 'replaceRecoveryKey'], ['which it learns at its next start', 'unfinished', 'createRecoveryKey']] as const)(
  'makes a backup again after another app turned it off and so deleted it, %s', async (_, expected, act) => {
    const {phone, open, element: openElement, achat: first} = await newAccount()
    let achat = first
    await achat.recovery.confirmKeySaved(achat.me, await achat.recovery.createRecoveryKey(achat.me))
    const {identity} = await keysOf(achat)
    const element = await openElement()
    if (expected === 'ready') deafen(phone)
    else await achat.stop()
    await element.getCrypto()!.disableKeyStorage()
    if (expected !== 'ready') achat = await open()
    expect(await keysOf(achat)).toEqual({identity, backup: undefined, recoveryKey: undefined})
    const state = stateOf(achat)
    await soon(() => expect(state()).toBe(expected))
    await achat.recovery.confirmKeySaved(achat.me, await achat.recovery[act](achat.me)) // what the screen offers then
    expect(await keysOf(achat)).toEqual({identity, backup: expect.any(String), recoveryKey: expect.any(String)})
  })

it('gets out of a set-up that nobody has the keys of, because the server took them and its answer got lost, by starting over', async () => {
  const {phone, device, element, achat, state} = await newAccount()
  const {recovery, me} = achat
  phone.network.between = async (request, send) => {
    const answer = await send(request)
    if (isUpload(request)) throw new TypeError('Failed to fetch')
    return answer
  }
  await expect(recovery.createRecoveryKey(me)).rejects.toThrow()
  await soon(() => expect(state()).toBe('stranded'))
  phone.network.between = null
  const orphan = await keysOf(achat)
  expect(orphan.identity).toBeDefined()
  expect(await recovery.startOver(me)).toEqual({step: 'password'})
  await expect(recovery.finishStartingOver(me, 'wrong')).rejects.toThrow('That password isn’t right')
  expect(await keysOf(achat)).toEqual(orphan)
  // The engine asks for the account's keys because of a new device, and hears the answer, which still has the old ones, once it has made new ones.
  const [isHeld, newKeysMade] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()]
  phone.network.between = async (request, send) => {
    if (request.url.endsWith('/keys/signatures/upload')) newKeysMade.resolve()
    const answer = await send(request)
    if (request.url.endsWith('/keys/query')) {
      isHeld.resolve()
      await newKeysMade.promise
    }
    return answer
  }
  await element()
  await isHeld.promise
  const key = await recovery.finishStartingOver(me, PASSWORD)
  phone.network.between = null
  await recovery.confirmKeySaved(me, key)
  expect((await keysOf(achat)).identity).not.toBe(orphan.identity)
  const fresh = await device().open()
  expect(await fresh.unlockWith(key)).toBe('opened')
})

// The server can accept both, and the last one counts. What the devices store after that gets into each other's way, so that sometimes neither key works.
it('calls a key saved only if it opens the account, when two devices made one at the same moment', async () => {
  const hal = await newcomer()
  const [both, arrived] = [Promise.withResolvers<void>(), new Set<string>()]
  const pair = await Promise.all([hal.device(), hal.device()].map(async ({phone, open}, i) => {
    const achat = await open()
    await untilOffered(achat)
    phone.network.between = async (request, send) => {
      if (isUpload(request)) {
        if (arrived.add(`${i}`).size === 2) both.resolve()
        await both.promise
      }
      return send(request)
    }
    return achat
  }))
  const made = await Promise.all(pair.map(async ({recovery, me}) => {
    const key = await recovery.createRecoveryKey(me).catch(() => null)
    return {key, isSaved: false}
  }))
  for (const [i, one] of made.entries()) if (one.key) one.isSaved = await pair[i]!.recovery.confirmKeySaved(pair[i]!.me, one.key).then(() => true, () => false)
  expect(arrived.size, 'or this tests nothing').toBe(2)
  const {unlockWith} = await hal.device().open()
  const saved = made.filter(({isSaved}) => isSaved)
  expect(saved.length).toBeLessThan(2)
  for (const {key} of saved) expect(await unlockWith(key!)).toBe('opened')
})

it('has a way on when no key opens the account any more, as when two devices got into each other’s way', async () => {
  const {achat, device: another, id} = await newAccount()
  const {recovery, me} = achat
  const lost = await recovery.createRecoveryKey(me)
  await recovery.confirmKeySaved(me, lost)
  // The account goes by another key from now on, and nothing is stored for that one.
  const headers = {Authorization: `Bearer ${await me.engine.rpc.session.accessToken()}`}
  const entry = (type: string) => `${me.session.homeserver}/_matrix/client/v3/user/${encodeURIComponent(id)}/account_data/m.secret_storage.${type}`
  const put = async (type: string, content: object) => expect((await fetch(entry(type), {method: 'PUT', headers, body: JSON.stringify(content)})).status).toBe(200)
  const {key: before} = await (await fetch(entry('default_key'), {headers})).json() as {key: string}
  await put('key.other', await (await fetch(entry(`key.${before}`), {headers})).json() as object)
  await put('default_key', {key: 'other'})
  const {unlockWith} = await another().open()
  expect(await unlockWith(lost).catch(() => 'not at all'), 'or this tests nothing').not.toBe('opened')

  const key = await recovery.createRecoveryKey(me).catch(async () => {
    const outcome = await recovery.startOver(me)
    return outcome.step === 'done' ? outcome.recovery_key : recovery.finishStartingOver(me, PASSWORD)
  })
  await recovery.confirmKeySaved(me, key)
  expect(await unlockWith(key)).toBe('opened')
})
