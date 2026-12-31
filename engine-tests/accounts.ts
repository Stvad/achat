// For the tests about an account's keys: somebody who has only ever used achat, what the server has of theirs, and what comes in between.
import type {MatrixClient} from 'matrix-js-sdk'
import {expect, inject, onTestFinished} from 'vitest'
import {deviceOf, newName, soon, type Started} from './achat.ts'
import {device, keysOnServer, PASSWORD, register, setUpRecovery} from './shared.ts'

export const NOTHING = {identity: undefined, backup: undefined, recoveryKey: undefined}

/** The public keys, the backup and the recovery key that the server has of whoever's token that is. */
export const keysOf = async ({me: {engine, session}}: Started) => keysOnServer(session.homeserver, session.user_id, await engine.rpc.session.accessToken())

/** Somebody whose account has no keys yet. */
export const newcomer = async () => {
  const homeserver = inject('homeserver')
  const {user, id} = await register(homeserver, `carol-${newName()}`)
  /** Another app of theirs, such as Element. */
  const element = async () => {
    const client = await device(homeserver, user)
    onTestFinished(() => client.stopClient())
    return client
  }
  return {user, id, device: () => deviceOf(user), element, setUpElsewhere: async () => {
    const client = await element()
    return {client, key: await setUpRecovery(client, user)}
  }}
}

/** What achat takes the account to be, as its screens have it. */
export const stateOf = ({recovery, me}: Started) => {
  let state: ReturnType<Started['recovery']['toEncryptionStatus']> = null
  onTestFinished(recovery.watchEncryptionStatus(me.engine, now => { state = now }))
  return () => state
}

/** Until a screen offers to make a recovery key, and somebody could tap it. Gives what the account is from then on, as `stateOf` does. */
export const untilOffered = async (achat: Started) => {
  const state = stateOf(achat)
  await soon(() => expect(state()).toBe('new'))
  await achat.untilServerKnowsIt()
  return state
}
/** A newcomer who has just opened achat on a phone. */
export const newAccount = async () => {
  const person = await newcomer()
  const {phone, open} = person.device()
  const achat = await open()
  return {...person, phone, open, achat, state: await untilOffered(achat)}
}

/** An identity on its way to the server, which would take the place of the one there. */
export const isUpload = ({method, url}: Request) => method === 'POST' && url.endsWith('/keys/device_signing/upload')
const byPassword = (user: string) => ({type: 'm.login.password', identifier: {type: 'm.id.user', user}, password: PASSWORD})
/** The same request with the person's password, as if they had just approved it on the server's page. */
export const approved = async (request: Request, user: string) => new Request(request, {body: JSON.stringify({...await request.json() as object, auth: byPassword(user)})})
/** In another app, somebody replaces their identity, as when they have lost their recovery key. */
export const replaceIdentity = (client: MatrixClient, user: string) => client.getCrypto()!.bootstrapCrossSigning({
  setupNewCrossSigning: true,
  authUploadDeviceSigningKeys: async request => { await request(byPassword(user)) },
})
