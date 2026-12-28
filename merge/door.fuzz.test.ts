// @vitest-environment node
import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import type {Database, Statement} from '../worker/database'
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

fuzz('does only what a device that’s in has signed, once and in time', 30, fc.asyncProperty(fc.array(step, {minLength: 30, maxLength: 80, size: 'max'}), async steps => {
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
    merge: async () => { merged++; return null }, tell: async () => void told++, refused: async () => {},
  }
  const call = async (path: string, body: object) => {
    const work: Promise<unknown>[] = []
    const {status, body: answer} = await knock({page: `${PLACE.origin}/`, db, main, now, later: one => void work.push(one)}, path, new Request(`https://x.example/${path}`, {method: 'POST', body: JSON.stringify(body), headers: {origin: PLACE.origin}}))
    await Promise.all(work)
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
    expect([sent.action, status]).toEqual([sent.action, !isRight ? 403 : sent.action === 'merge' ? 202 : 200])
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

/** What a call has to wait for: the database, and achat's own Worker. */
type Wait = <T>(act: () => Promise<T>) => Promise<T>

/** Calls at the same moment. Each time all of them wait for something, the next of `picks` says who gets it. */
const atOnce = async <T>(calls: ((wait: Wait) => Promise<T>)[], picks: number[]): Promise<T[]> => {
  const going = new Set<{asked: (() => void)[]}>()
  const all = Promise.all(calls.map(async call => {
    const one = {asked: [] as (() => void)[]}
    going.add(one)
    try {
      return await call(async act => {
        await new Promise<void>(resolve => one.asked.push(resolve))
        return act()
      })
    } finally {
      going.delete(one)
    }
  }))
  for (let turn = 0; going.size; turn++) {
    // Signatures are checked meanwhile, which takes as long as it takes.
    while ([...going].some(({asked}) => !asked.length)) await new Promise(resolve => setImmediate(resolve))
    if (going.size) [...going][(picks[turn] ?? 0) % going.size].asked.shift()!()
    await new Promise(resolve => setImmediate(resolve))
  }
  return all
}

const waiting = (db: Database, wait: Wait): Database => {
  const wrap = (statement: Statement): Statement => ({
    ...statement, bind: (...values) => wrap(statement.bind(...values)),
    first: <Row>() => wait(() => statement.first<Row>()), all: <Row>() => wait(() => statement.all<Row>()), run: () => wait(() => statement.run()),
  })
  // The secret never changes.
  return {prepare: sql => (sql.includes('merge_secret') ? db.prepare(sql) : wrap(db.prepare(sql))), batch: statements => wait(() => db.batch(statements))}
}

const signed = fc.oneof(
  fc.record({do: fc.constant('merge'), by: fc.nat(2)}), fc.record({do: fc.constant('invite'), by: fc.nat(2)}),
  fc.record({do: fc.constant('remove'), by: fc.nat(2), target: fc.nat(2)}), fc.record({do: fc.constant('add'), code: fc.nat(1)}))

fuzz('and so when several come at the same moment, sent twice perhaps, and GitHub refuses one', 40, fc.asyncProperty(
  fc.array(signed, {minLength: 2, maxLength: 4}), fc.option(fc.nat(3)), fc.nat(3), fc.array(fc.nat(3), {minLength: 20, maxLength: 40}), async (wanted, twice, refused, picks) => {
    const now = Date.parse('2026-12-26')
    const {db, rows} = createTestDatabase()
    const devices = await Promise.all([0, 1, 2].map(() => createDevice(PLACE)))
    const merged: boolean[] = []
    const send = async (path: string, body: object, wait: Wait = act => act()) => {
      const main: Main = {
        show: async pull => ({view: {state: 'open', change: null}, approve: {pull, sha: 'a', changes: 'c', words: 'w'}}), tell: () => wait(async () => {}), refused: async () => {},
        merge: () => wait(async () => (merged.push(merged.length !== refused), merged.at(-1) ? null : 'It has changed.')),
      }
      const work: Promise<unknown>[] = []
      const {status, body: answer} = await knock({page: `${PLACE.origin}/`, db: waiting(db, wait), main, now, later: one => void work.push(one)}, path, new Request(`https://x.example/${path}`, {method: 'POST', body: JSON.stringify(body), headers: {origin: PLACE.origin}}))
      await Promise.all(work)
      return {status, answer: answer as {challenge: string; link: string; invite: string; devices: {remove: string}[]}}
    }
    const sign = async (by: number, challenge: string) => devices[by].sign(fromBase64Url(challenge) as Bytes)
    const isOpen = async (code: string) => (await send('open', {code})).status === 200

    for (const [i, {id, create}] of devices.entries()) {
      const {passkey} = (await readNew(PLACE, await create(new Uint8Array(1))))!
      await db.prepare('INSERT INTO merge_passkeys VALUES (?, ?, ?, ?)').bind(id, passkey.key, 'Mac', now + i).run()
    }
    const list = async (by: number) => (await send('act', await sign(by, (await send('open', {devices: true})).answer.challenge))).answer
    const link = async (by: number) => (await send('act', await sign(by, (await list(by)).invite))).answer.link.split('#')[1]
    const codes = [await link(0), await link(1)]

    // All are signed before the first arrives.
    const letters = await Promise.all(wanted.map(async one => {
      if (one.do === 'add') {
        const [code, device] = [codes[one.code], await createDevice(PLACE)]
        return {...one, id: device.id, path: 'add', body: {code, answer: await device.create(fromBase64Url((await send('open', {code})).answer.challenge) as Bytes)}}
      }
      const challenge = one.do === 'merge' ? (await send('open', {pull: 7})).answer.challenge : one.do === 'invite' ? (await list(one.by)).invite : (await list(one.by)).devices[one.target].remove
      return {...one, id: devices[one.by].id, path: 'act', body: await sign(one.by, challenge)}
    }))
    const sent = twice === null ? letters : [...letters, letters[twice % letters.length]]
    const answers = await atOnce(sent.map(({path, body}) => (wait: Wait) => send(path, body, wait)), picks)

    const isIn = new Set(rows('SELECT id FROM merge_passkeys').map(({id}) => id))
    const done = letters.map(letter => ({...letter, answers: answers.filter((_, i) => sent[i] === letter && answers[i].status !== 403)}))
    const removed = done.flatMap(one => (one.do === 'remove' && one.answers.length ? [devices[one.target].id] : []))
    expect(devices.map(({id}) => id).filter(id => !isIn.has(id)).sort(), 'out are those that were removed').toEqual([...new Set(removed)].sort())
    for (const one of done) {
      // One that is removed at that moment may just have made it.
      if (one.do !== 'add') expect(one.answers.length).toBeOneOf(removed.includes(one.id) ? [0, 1] : [1])
      else expect(one.answers.length, 'a device is in if it was told so').toBe(isIn.has(one.id) ? 1 : 0)
      if (one.do !== 'invite' || !one.answers.length) continue
      const works = await isOpen(one.answers[0].answer.link.split('#')[1])
      if (removed.includes(one.id)) expect(works, 'a link from one that was removed').toBe(false)
      else if (!removed.length) expect(works).toBe(true)
    }
    expect(answers.filter((_, i) => sent[i].do === 'merge' && answers[i].status === 202)).toHaveLength(merged.length)
    const refusals = rows('SELECT words FROM merge_used WHERE approved IS NOT NULL AND ended_at IS NOT NULL').map(({words}) => words)
    expect(refusals.sort()).toEqual(merged.map(isMerged => (isMerged ? null : 'It has changed.')).sort())
    for (const [i, code] of codes.entries()) {
      const added = done.filter(one => one.do === 'add' && one.code === i)
      const [asked, count] = [added.length, added.filter(one => one.answers.length).length]
      expect(count).toBeOneOf(!asked ? [0] : removed.length ? [0, 1] : [1])
      expect(await isOpen(code), 'an invitation that was used, or made before somebody was removed').toBe(!asked && !removed.length)
    }
  }))
