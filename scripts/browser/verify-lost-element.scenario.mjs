// Another app, here Element's library, sends the last two messages of a comparison of emoji in the wrong order. achat can't keep it
// from that, and the new device drops one of them.
import assert from 'node:assert/strict'
import {CryptoEvent} from 'matrix-js-sdk/lib/crypto-api/index.js'
import {until, untilHeard} from './fixture.mjs'
import {askOtherDevices, emojiOn, readsHistory, verificationStep} from './newcomer.mjs'

export const everyFewHours = 'that one can start again has fast tests (verification.test.ts), and the recovery key helps meanwhile'

const MATCH = {name: 'They match', exact: true}

export const run = async ({page, app, alice, signIn, step}) => {
  const requests = []
  alice.on(CryptoEvent.VerificationRequestReceived, request => requests.push(request))
  await page.goto(app)
  await signIn()
  const compareWithElement = async nth => {
    const request = await untilHeard(alice, 'the other app to be asked', () => requests[nth])
    await request.accept()
    const verifier = await until('the comparison', () => request.verifier)
    const shown = new Promise(resolve => verifier.on('show_sas', resolve))
    void verifier.verify().catch(() => {})
    const sas = await shown
    assert.deepEqual(await emojiOn(page), sas.sas.emoji.map(([symbol]) => symbol))
    return sas
  }
  await askOtherDevices(page)
  const sas = await compareWithElement(0)
  const send = alice.http.authedRequest.bind(alice.http)
  const [asked, ended] = [Promise.withResolvers(), Promise.withResolvers()]
  alice.http.authedRequest = async (method, path, ...rest) => {
    const kind = verificationStep(path)
    if (kind === 'mac') {
      asked.resolve()
      await ended.promise
    }
    const answer = await send(method, path, ...rest)
    if (kind === 'done') ended.resolve()
    return answer
  }
  void sas.confirm()
  await asked.promise
  await page.getByRole('button', MATCH).click()
  await page.getByRole('button', {name: 'Start again'}).waitFor({timeout: 40_000})
  alice.http.authedRequest = send
  await page.getByRole('button', {name: 'Start again'}).click()
  const next = await compareWithElement(1)
  await next.confirm() // first, or its last two messages can change places by themselves
  await page.getByRole('button', MATCH).click()
  await page.getByRole('heading', {name: 'Verified', exact: true}).waitFor()
  await page.getByRole('button', {name: 'Done'}).click()
  await readsHistory(page)
  step('a new device that hears another app’s last messages in the wrong order can start again, and gets the keys')
}
