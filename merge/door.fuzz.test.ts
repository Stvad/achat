// @vitest-environment node
import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {createTestDatabase} from '../worker/database.testing'
import {fromBase64Url, type Bytes} from './bytes'
import {LASTS} from './challenge'
import {createDevice} from './device.testing'
import {hashOf, INVITED, knock, type Main} from './door'
import {readNew} from './passkey'

// Devices come and go, sign, send things late, twice, or with somebody else's code, in any order. A
// simple list of who is in and what was used says what may happen, and nothing else may.

const PLACE = {origin: 'https://merge.example', host: 'merge.example'}
interface Code {code: string; until: number; isGood: boolean}
/** Something that was signed, which can be sent at any time, and again. */
interface Letter {
  path: 'act' | 'add'
  by: number
  action: 'merge' | 'devices' | 'invite' | 'remove' | 'add'
  until: number
  isUsed: boolean
  body: object
  target?: string
  code?: Code
}

const step = fc.record({
  do: fc.constantFrom('invite from the Mac', 'sign merge', 'sign devices', 'sign invite', 'sign remove', ...Array<'make a passkey'>(3).fill('make a passkey'), ...Array<'send'>(6).fill('send'), 'wait'),
  who: fc.nat(3), pick: fc.nat(50), other: fc.nat(50), wait: fc.constantFrom(1000, 1000, LASTS - 1, LASTS, INVITED),
})

fuzz('does only what a device that’s in has signed, once and in time', 60, fc.asyncProperty(fc.array(step, {minLength: 30, maxLength: 80, size: 'max'}), async steps => {
  const {db, rows} = createTestDatabase()
  const devices = await Promise.all([0, 1, 2, 3].map(() => createDevice(PLACE)))
  const [isIn, codes, letters] = [new Set<string>(), [] as Code[], [] as Letter[]]
  let [now, merged, told] = [Date.parse('2026-12-26'), 0, 0]
  // Two are in from the beginning, or little would happen.
  for (const device of devices.slice(0, 2)) {
    const {passkey} = (await readNew(PLACE, await device.create(new Uint8Array(1))))!
    await db.prepare('INSERT INTO merge_passkeys VALUES (?, ?, ?, ?)').bind(passkey.id, passkey.key, 'Mac', now).run()
    isIn.add(device.id)
  }
  const main: Main = {
    show: async pull => ({view: {state: 'open', change: null}, approve: {pull, sha: 'a', changes: 'c', words: 'w'}}),
    merge: async () => { merged++; return null }, tell: async () => void told++,
  }
  const call = async (path: string, body: object) => {
    const {status, body: answer} = await knock({page: `${PLACE.origin}/`, db, main, now}, path, new Request(`https://x.example/${path}`, {method: 'POST', body: JSON.stringify(body), headers: {origin: PLACE.origin}}))
    return {status, answer: answer as {challenge?: string; link?: string; invite?: string; devices?: {remove: string}[]}}
  }
  const letter = async (by: number, action: Letter['action'], challenge: string, more: Partial<Letter> = {}) =>
    void letters.push({path: 'act', by, action, until: now + LASTS, isUsed: false, body: await devices[by].sign(fromBase64Url(challenge) as Bytes), ...more})
  /** What a device that's in gets to sign on the page with devices. */
  const list = async (by: number) => (await call('act', await devices[by].sign(fromBase64Url((await call('open', {devices: true})).answer.challenge) as Bytes))).answer
  const isOpen = ({isGood, until}: Code) => isGood && now < until

  for (const {do: what, who, pick, other, wait} of steps) {
    const {id} = devices[who]
    const code = codes.length ? codes[pick % codes.length] : null
    if (what === 'wait') now += wait
    if (what === 'invite from the Mac') {
      const made = {code: `code-${codes.length}`, until: now + INVITED, isGood: true}
      await db.prepare('INSERT INTO merge_invitations VALUES (?, ?)').bind(await hashOf(made.code), made.until).run()
      codes.push(made)
    }
    if (what === 'sign merge') await letter(who, 'merge', (await call('open', {pull: 7})).answer.challenge!)
    if (what === 'sign devices') await letter(who, 'devices', (await call('open', {devices: true})).answer.challenge!)
    if (what === 'sign invite' && isIn.has(id)) await letter(who, 'invite', (await list(who)).invite!)
    if (what === 'sign remove' && isIn.has(id)) {
      const inOrder = rows('SELECT id FROM merge_passkeys ORDER BY added_at, id').map(row => String(row.id))
      const index = other % inOrder.length
      await letter(who, 'remove', (await list(who)).devices![index].remove, {target: inOrder[index]})
    }
    if (what === 'make a passkey' && code) {
      const {status, answer} = await call('open', {code: code.code})
      expect(status).toBe(isOpen(code) ? 200 : 403)
      // Sent with this code or with another. A device that's in would make another passkey.
      const sentWith = codes[other % 3 ? codes.indexOf(code) : other % codes.length]
      if (status === 200 && !isIn.has(id)) letters.push({path: 'add', by: who, action: 'add', until: now + LASTS, isUsed: false, code: sentWith, target: code.code,
        body: {code: sentWith.code, answer: await devices[who].create(fromBase64Url(answer.challenge) as Bytes)}})
    }
    if (what !== 'send' || !letters.length) continue

    // The latest ones more often, or most would be too old.
    const sent = letters[Math.max(0, letters.length - 1 - pick % 4)]
    const sender = devices[sent.by].id
    if (sent.path === 'add' && isIn.has(sender)) continue
    const isRight = !sent.isUsed && now < sent.until && (sent.path === 'act' ? isIn.has(sender) : sent.code!.code === sent.target && isOpen(sent.code!))
    const [mergedBefore, toldBefore, removes] = [merged, told, sent.action === 'remove' && isIn.has(sent.target!)]
    const {status, answer} = await call(sent.path, sent.body)
    expect([sent.action, status]).toEqual([sent.action, isRight ? 200 : 403])
    if (isRight) sent.isUsed = true
    if (isRight && sent.action === 'add') {
      isIn.add(sender)
      sent.code!.isGood = false
    }
    if (isRight && sent.action === 'remove') {
      isIn.delete(sent.target!)
      for (const one of codes) one.isGood = false
    }
    if (isRight && sent.action === 'invite') codes.push({code: answer.link!.split('#')[1], until: now + INVITED, isGood: true})
    expect([merged - mergedBefore, told - toldBefore]).toEqual([isRight && sent.action === 'merge' ? 1 : 0, isRight && (sent.action === 'add' || removes) ? 1 : 0])
    expect(rows('SELECT id FROM merge_passkeys').map(row => row.id).sort()).toEqual([...isIn].sort())
  }
}))
