// Two devices of one account that ask each other to compare emoji, on a slow connection. What the engine tells of the other one, only it knows.
import {CryptoEvent, type VerificationRequest} from 'matrix-js-sdk/lib/crypto-api/index.js'
import {expect, it} from 'vitest'
import {people, soon} from './achat.ts'
import {untilHeard} from './shared.ts'

/** achat asks Alice's other app, which asks achat, too. The answer to achat's first request comes only after achat has heard that both are called off. */
const cross = async ({isEmojiOnly = false} = {}) => {
  const {alice, open, phone} = await people()
  const achat = await open()
  const {chat: {verification}, engine, me} = achat
  await achat.unlock()
  await soon(async () => expect(await engine.rpc.encryption.status()).toMatchObject({verification: 'verified'}))
  const [id, crypto] = [alice.getUserId()!, alice.getCrypto()!]
  const own = me.session.device_id
  await untilHeard(alice, 'the other app to know achat', async () => (await crypto.getUserDeviceInfo([id], true)).get(id)?.has(own))
  if (isEmojiOnly) (crypto as unknown as {setSupportedVerificationMethods(methods: string[]): void}).setSupportedVerificationMethods(['m.sas.v1'])
  const got: VerificationRequest[] = []
  alice.on(CryptoEvent.VerificationRequestReceived, request => void got.push(request))
  const heard: string[] = []
  engine.onEvent(event => { if (event.type === 'verification') heard.push(`${event.flow_id} ${event.state.phase}`) })
  const answer = Promise.withResolvers<void>()
  let requests = 0
  phone.network.between = async (request, send) => {
    if (!request.url.includes('/sendToDevice/m.key.verification.request')) return send(request)
    const isFirst = ++requests === 1
    const answered = await send(request)
    if (isFirst) await answer.promise
    return answered
  }
  void verification.start(alice.getDeviceId()!)
  await soon(() => expect(got).toHaveLength(1))
  const theirs = await crypto.requestDeviceVerification(id, own)
  await soon(() => expect(heard).toContain(`${theirs.transactionId} cancelled`))
  answer.resolve()
  await soon(() => expect(got).toHaveLength(2))
  return {verification, second: got[1]!, asked: () => requests, hasHeard: (phase: string) => heard.includes(`${got[1]!.transactionId} ${phase}`)}
}

it.each([['only emoji', true, 'waiting'], ['codes, too', false, 'choose']])('takes a No from an app that can compare %s, once it has taken up the request', async (_, isEmojiOnly, phase) => {
  const {verification, second, asked, hasHeard} = await cross({isEmojiOnly})
  await second.accept()
  await soon(() => expect(hasHeard(phase)).toBe(true))
  await second.cancel()
  await soon(() => expect(verification.current()).toMatchObject({step: 'ended'}))
  expect(asked()).toBe(2)
})
