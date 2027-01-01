// Two people with achat, who ask each other to compare emoji at the same moment. The engine calls off both.
import assert from 'node:assert/strict'
import {CryptoEvent, VerificationPhase} from 'matrix-js-sdk/lib/crypto-api/index.js'
import {hold, until} from './fixture.mjs'
import {emojiOn, newDevice, unlockWith} from './newcomer.mjs'

export const failsLate = 'https://github.com/Stvad/achat/issues/921'
export const everyFewHours = 'that they’re told and get to compare has a test with the real engine (comparing-people.test.ts)'

export const run = async world => {
  const {page, app, gate, alice, bob, friend, friendsRecoveryKey, signIn, unlock, step, shot} = world
  await page.goto(app)
  await signIn()
  await unlock()
  const {page: other, close} = await newDevice(world, friend)
  await unlockWith(other, friendsRecoveryKey)
  await other.getByRole('button', {name: 'Unlock'}).waitFor({state: 'detached'})

  const open = async (on, who) => {
    await on.goto(`${app}/#/screen/verify/${encodeURIComponent(who.getUserId())}`)
    return on.getByRole('region', {name: 'Who is this?'}).getByRole('button', {name: /^Ask/})
  }
  // Without a chat that they both know as one of two, each of them would make one.
  const {room_id: direct} = await alice.createRoom({preset: 'trusted_private_chat', is_direct: true, invite: [bob.getUserId()], initial_state: [{type: 'm.room.encryption', content: {algorithm: 'm.megolm.v1.aes-sha2'}}]})
  await bob.joinRoom(direct)
  for (const [client, who] of [[alice, bob], [bob, alice]]) await client.setAccountData('m.direct', {[who.getUserId()]: [direct]})
  await Promise.all([page, other].map(async on => {
    await on.getByRole('button', {name: 'People', exact: true}).click()
    // The invitation is there too, and doesn't say yet whose chat it is.
    await on.locator(`a[href*="${encodeURIComponent(direct)}"]`, {hasNotText: 'You’re invited'}).first().waitFor()
  }))

  const asks = [await open(page, bob), await open(other, alice)]
  await Promise.all(asks.map(ask => ask.waitFor()))
  // Their other apps, Element's library, hear the requests too, and call off the next one while they take one of these for open.
  const heard = []
  for (const client of [alice, bob]) client.on(CryptoEvent.VerificationRequestReceived, request => heard.push(request))
  const hearAgain = hold(gate, 'syncsHeld')
  const sent = []
  gate.meddle = ({method, path}) => void (method !== 'GET' && sent.push(`${method} ${path.replace(/^.*_matrix.client./, '')}`))
  const requests = () => sent.filter(what => /\/send\/m\.room\.(encrypted|message)/.test(what)).length
  await Promise.all(asks.map(ask => ask.click()))
  await until('both to have asked', () => requests() === 2).catch(error => { throw new Error(`${error.message}. Sent: ${sent.join('\n')}`) })
  // That library fetches keys before it takes in a request, and one that's called off meanwhile stays open there for good.
  await until('the other apps to have heard both', () => heard.length === 2)
  hearAgain()
  const pages = [page, other]
  await Promise.all(pages.map(on => on.getByText(/you both asked at the same moment/).waitFor()))
  await shot('both')
  await other.getByRole('button', {name: 'Try again'}).waitFor()
  await until('the other apps to know that both are over', () => heard.every(({phase}) => phase === VerificationPhase.Cancelled))
  await page.getByRole('button', {name: 'Try again'}).click()
  await other.getByRole('button', {name: 'Compare emoji now'}).click()
  const [here, there] = await Promise.all(pages.map(emojiOn))
  assert.deepEqual(here, there)
  await shot('emoji')
  const others = Promise.withResolvers()
  let [sentByHer, overtook] = [0, false]
  // Her confirmation is slow to go out, and his is there first. In the chat, nothing tells it from what ends the comparison.
  gate.meddle = async ({method, path, token}) => {
    if (method !== 'PUT' || !/\/send\/m\.room\.encrypted\//.test(path)) return
    if (token !== gate.tokens[0]) return others.resolve()
    if (++sentByHer > 1) return
    await others.promise
    await new Promise(resolve => setTimeout(resolve, 2000)) // eslint-disable-line tests/no-waiting -- to see that something doesn't happen
    overtook = sentByHer > 1
  }
  await Promise.all(pages.map(on => on.getByRole('button', {name: 'They match', exact: true}).click()))
  await Promise.all(pages.map(on => on.getByRole('heading', {name: 'Verified', exact: true}).waitFor()))
  assert.ok(!overtook, 'the end has to wait for the confirmation')
  step('two people who ask each other at the same moment are told, and get to compare when one of them tries again')
  await close()
}
