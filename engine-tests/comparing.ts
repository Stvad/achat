// Comparing emoji: achat on several devices, and the other app that the browser scenarios have too.
import type {MatrixClient} from 'matrix-js-sdk'
import {CryptoEvent, type ShowSasCallbacks, type VerificationRequest, type Verifier} from 'matrix-js-sdk/lib/crypto-api/index.js'
import {expect} from 'vitest'
// @ts-expect-error A script without types.
import * as fixture from '../scripts/browser/fixture.mjs'
// @ts-expect-error A script without types.
import * as newcomer from '../scripts/browser/newcomer.mjs'
import {type Achat, type deviceOf, soon} from './achat.ts'
import {untilHeard} from './shared.ts'

export const {verify} = fixture as {
  /** On Alice's other app, without comparing anything. */
  verify(alice: MatrixClient, bob: MatrixClient): Promise<void>
}
export const {FOREIGN_BACKUP} = newcomer as {FOREIGN_BACKUP: object}

export type Side = Achat['chat']['verification'] | Achat['chat']['verifyPerson']
export const pause = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))
export type Device = ReturnType<typeof deviceOf>['phone']

/** Where a comparison is on one side, its own devices' and another person's told in the same way. */
export const nowOf = (side: Side) => {
  const current = side.current()
  return current && 'now' in current ? current.now : current
}
export const untilIt = (side: Side, wanted: object | null) => soon(() => expect(nowOf(side)).toEqual(wanted))
const emojiOf = (side: Side) => soon(() => {
  const now = nowOf(side)
  if (now?.step !== 'compare') throw new Error(`It shows no emoji, but ${JSON.stringify(now)}`)
  return now.emoji.map(({symbol}) => symbol)
})
/** Until both show the same seven. */
export const untilTheySeeTheSame = async (...sides: Side[]) => {
  const [here, ...others] = await Promise.all(sides.map(emojiOf))
  expect(here).toHaveLength(7)
  others.forEach(there => expect(there).toEqual(here))
}
export const seesEmojiOf = async (side: Side, sas: ShowSasCallbacks) => expect(await emojiOf(side)).toEqual(sas.sas.emoji!.map(([symbol]) => symbol))
export const DONE = {step: 'done'}
export const bothSayTheyMatch = async (...sides: Side[]) => {
  await Promise.all(sides.map(side => side.match()))
  await Promise.all(sides.map(side => untilIt(side, DONE)))
}

/** Which message of a comparison a request sends from device to device, such as `mac`, if it's one. */
export const stepIn = ({url}: {url: string}) => /\/sendToDevice\/m\.key\.verification\.(\w+)/.exec(url)?.[1]

/** Until achat has somebody's keys from the server. Before that it can't ask them anything, and says so. */
export const hasKeysOf = ({engine}: Pick<Achat, 'engine'>, userId: string) =>
  soon(async () => expect((await engine.rpc.encryption.userSecurity({user_id: userId})).verification).not.toBe('unknown'))

/** What another app gets asked, in its order. */
export const requestsTo = (client: MatrixClient) => {
  const all: VerificationRequest[] = []
  client.on(CryptoEvent.VerificationRequestReceived, request => void all.push(request))
  return {all, nth: (n: number) => untilHeard(client, 'the request', () => all[n])}
}
/** The other app's half, up to where its person has to say whether the emoji are the same. */
export const emojiIn = (request: VerificationRequest): Promise<ShowSasCallbacks> => {
  const begun = new Set<Verifier>()
  return soon(() => {
    const {verifier} = request // asked each time, because the library can put another one in its place
    if (verifier && !begun.has(verifier)) {
      begun.add(verifier)
      void verifier.verify().catch(() => {})
    }
    return verifier?.getShowSasCallbacks() ?? Promise.reject(new Error('It shows no emoji yet'))
  })
}
/** Whether another app counts someone's device as verified by its owner. */
export const seesAsVerified = async (client: MatrixClient, userId: string, deviceId: string) => {
  await client.getCrypto()!.getUserDeviceInfo([userId], true)
  return !!(await client.getCrypto()!.getDeviceVerificationStatus(userId, deviceId))?.signedByOwner
}
