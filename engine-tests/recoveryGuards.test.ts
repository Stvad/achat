// The keys an account has survive whatever the server and other devices do meanwhile.
import {expect, it} from 'vitest'
import {approved, deafen, isUpload, keysOf, newcomer, NOTHING, stateOf, untilOffered} from './accounts.ts'
import {soon} from './achat.ts'
import {PASSWORD} from './shared.ts'

const HAS_KEYS = 'already has encryption keys'

it.each([
  ['its backup', /\/room_keys\/version$/], ['its recovery key', /\/m\.secret_storage\.default_key$/], ['its identity', /\/keys\/query$/],
])('makes no keys while the server can’t say what the account has: %s', async (_, unclear) => {
  const {phone, open} = (await newcomer()).device()
  const achat = await open()
  await untilOffered(achat)
  phone.network.between = async (request, send) => unclear.test(request.url) ? Response.json({}, {status: 500}) : send(request)
  await expect(achat.recovery.createRecoveryKey(achat.me)).rejects.toThrow()
  phone.network.between = null
  expect(await keysOf(achat)).toEqual(NOTHING)
  await achat.recovery.createRecoveryKey(achat.me) // now it can
})

it('leaves keys alone that another app made and this one hasn’t heard of, even where the server would replace them, and takes that app’s recovery key', async () => {
  const dan = await newcomer()
  const {phone, open} = dan.device()
  const achat = await open()
  const state = stateOf(achat)
  await untilOffered(achat)
  const hearAgain = deafen(phone, async (request, send) => send(isUpload(request) ? await approved(request, dan.user) : request))
  const {key} = await dan.setUpElsewhere()
  const theirs = await keysOf(achat)
  await expect(achat.recovery.createRecoveryKey(achat.me)).rejects.toThrow(HAS_KEYS)
  expect(await keysOf(achat)).toEqual(theirs)
  expect(state(), 'or it has heard of them').toBe('new')
  hearAgain()
  expect(await achat.recovery.unlockWithRecoveryKey(achat.me, key)).toBe('opened')
  await soon(() => expect(state()).toBe('ready'))
})

it('makes no recovery key for an identity that another app has replaced, before it hears of that', async () => {
  const dan = await newcomer()
  const {client, key} = await dan.setUpElsewhere()
  const {phone, open} = dan.device()
  const achat = await open()
  const state = stateOf(achat)
  await achat.recovery.unlockWithRecoveryKey(achat.me, key)
  await soon(() => expect(state()).toBe('ready'))
  const before = await keysOf(achat)
  deafen(phone)
  await client.getCrypto()!.bootstrapCrossSigning({
    setupNewCrossSigning: true,
    authUploadDeviceSigningKeys: async request => { await request({type: 'm.login.password', identifier: {type: 'm.id.user', user: dan.user}, password: PASSWORD}) },
  })
  const replaced = await keysOf(achat)
  expect(replaced, 'only the identity, so the backup doesn’t give it away').toEqual({...before, identity: expect.not.stringMatching(before.identity!)})
  await expect(achat.recovery.replaceRecoveryKey(achat.me)).rejects.toThrow('doesn’t have all of your account’s keys')
  expect(await keysOf(achat)).toEqual(replaced)
  expect(state(), 'or it has heard of it').toBe('ready')
})

it('leaves keys alone that appear between its look and its own', async () => {
  const eve = await newcomer()
  const {phone, open} = eve.device()
  const achat = await open()
  await untilOffered(achat)
  let made: Promise<{key: string; theirs: object}> | undefined
  phone.network.between = async (request, send) => {
    if (isUpload(request)) await (made ??= eve.setUpElsewhere().then(async ({key}) => ({key, theirs: await keysOf(achat)})))
    return send(request)
  }
  await expect(achat.recovery.createRecoveryKey(achat.me)).rejects.toThrow(HAS_KEYS)
  const {key, theirs} = await made!
  // Nor is anything left waiting that would go on with a password.
  await expect(achat.recovery.finishStartingOver(achat.me, PASSWORD)).rejects.toThrow()
  expect(await keysOf(achat)).toEqual(theirs)
  expect(await achat.recovery.unlockWithRecoveryKey(achat.me, key)).toBe('opened')
})
