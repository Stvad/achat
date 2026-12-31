// For the tests about an account's keys: somebody who has only ever used achat, what the server has of theirs, and what comes in between.
// @ts-expect-error A script without types.
import * as scripts from '../scripts/browser/newcomer.mjs'
import type {MatrixClient} from 'matrix-js-sdk'
import {expect, inject, onTestFinished} from 'vitest'
import {deviceOf, newName, soon} from './achat.ts'
import {device, PASSWORD, post, setUpRecovery} from './shared.ts'

type Phone = ReturnType<typeof deviceOf>['phone']
export type Started = Awaited<ReturnType<ReturnType<typeof deviceOf>['open']>>
interface Keys {identity: string | undefined; backup: string | undefined; recoveryKey: string | undefined}
export const {FOREIGN_BACKUP, seesAsVerified} = scripts as {FOREIGN_BACKUP: object; seesAsVerified(client: MatrixClient, id: string, deviceId: string): Promise<boolean>}
const {keysOnServer, register} = scripts as {
  keysOnServer(homeserver: string, id: string, token: string | null): Promise<Keys>
  register(homeserver: string, user: string): Promise<{user: string; id: string}>
}
export const NOTHING: Keys = {identity: undefined, backup: undefined, recoveryKey: undefined}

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

/** Until a screen offers to make a recovery key, and nobody could tap it sooner: a moment later the server knows this device, without which achat takes no
 *  word about the account. */
export const untilOffered = async (achat: Started) => {
  const state = stateOf(achat)
  await soon(() => expect(state()).toBe('new'))
  const {engine, session: {homeserver, user_id: id, device_id: device}} = achat.me
  const token = await engine.rpc.session.accessToken()
  await soon(async () => {
    const {device_keys: known} = await (await post(`${homeserver}/_matrix/client/v3/keys/query`, token, {device_keys: {[id]: []}})).json() as {device_keys: Record<string, object>}
    expect(known[id]).toHaveProperty(device)
  })
}
/** Opens the room, and waits until it says that. */
export const reads = async ({chat, untilItHas}: Started, roomId: string, text: string) => {
  await untilItHas(roomId)
  await soon(() => expect(chat.messages(roomId).map(({body}) => body)).toContain(text))
}

const isSync = ({url}: Request) => new URL(url).pathname.endsWith('/sync')
/** An identity on its way to the server, which would take the place of the one there. */
export const isUpload = ({method, url}: Request) => method === 'POST' && url.endsWith('/keys/device_signing/upload')
/** The same request with the person's password, as if they had just approved it on the server's page. */
export const approved = async (request: Request, user: string) =>
  new Request(request, {body: JSON.stringify({...await request.json() as object, auth: {type: 'm.login.password', identifier: {type: 'm.id.user', user}, password: PASSWORD}})})

/** From now on nothing comes by itself, though all else works, until the returned function is called. `rule` sees the rest. */
export const deafen = ({network}: Phone, rule: NonNullable<Phone['network']['between']> = (request, send) => send(request)) => {
  const {promise, resolve} = Promise.withResolvers<void>()
  network.between = async (request, send) => {
    if (!isSync(request)) return rule(request, send)
    await promise
    return send(request)
  }
  // Ends the one that waits at the server.
  network.setOnline(false)
  network.setOnline(true)
  return () => {
    network.between = null
    resolve()
  }
}
