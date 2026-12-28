// What the page for merging asks (merge/page/), and who may have what done: whoever holds one of the
// owner's passkeys, for the one thing that it signed. It's the same wherever the page is.
import type {Database} from '../worker/database'
import {fromBase64Url, sha256, toBase64Url, toBytes, type Bytes} from './bytes'
import {createChallenge, readChallenge, readOurs, type Action} from './challenge'
import {connectOrders} from './orders'
import {readNew, readSigned} from './passkey'
import {connectStore, type Device} from './store'

/** What somebody approves: a commit, what merging it changes, and what the pull request says about itself. */
export type Approved = Omit<Action & {do: 'merge'}, 'do'>
export interface View {
  state: 'open' | 'merged' | 'closed'
  /** What there is to read, also once it's merged. Null if nothing is ready, or nobody noted what was merged. */
  change: null | {
    commit: string
    /** When the server first saw that commit. Nothing on the device can make it look older. */
    since: number
    /** Stands for all that is signed. If it's another one, there's something new to read, though the rest may look the same. */
    version: string
    title: string
    what: string
    notTested: string
    /** Whether its description says more than these two. */
    hasMore: boolean
    files: {path: string; added: number; removed: number}[]
    /** The sensitive parts it changes. Finishes "it changes …". */
    parts: string[]
    /** The files it changes that GitHub runs. Missing in what an older version noted. */
    workflows?: string[]
    /** What an automatic review found in it, and what became of that. */
    review: string | null
    /** Why the button can't merge it. */
    problem: string | null
    /** Its checks still run, so approving it has it merged once they pass. */
    isRunning: boolean
    /** That has been done. */
    isApproved: boolean
  }
}
/** The device whose passkey signed it. */
export type By = Pick<Device, 'id' | 'name'>
/** An approval that is being worked on, for whoever merges. */
export interface Order {
  once: string
  /** This isn't the call that it came with, so something may have been written since. */
  isLate: boolean
  /** The last thing in the room when it was given. Null if nobody has noted that. */
  after: string | null
  noteAfter(id: string): Promise<unknown>
  /** Whether it still counts. To be asked right before merging. */
  counts(): Promise<boolean>
}
/** The part of achat's Worker that knows about pull requests, and has the key to GitHub. */
export interface Main {
  /** Asks nobody else, because anyone can open the page. */
  show(pull: number): Promise<{view: View; approve: Approved | null} | null>
  /** Merges exactly that, now or once its checks have passed, or says why not. Safe to repeat for the same order.
   *  `by`: null if the device was removed since. Then it merges nothing, but that may have been done before. */
  merge(approved: Approved, by: By | null, order: Order): Promise<string | null>
  /** Says to the owner, where the chat talks about that pull request, why it wasn't merged. Not twice for the same `once`. */
  refused(pull: number, once: string, why: string): Promise<void>
  /** Says something in the chat, to the owner. `occasion` keeps it from being said twice. */
  tell(occasion: string, words: string): Promise<void>
}
export interface Door {
  /** The address of the page, with a slash at the end. */
  page: string
  db: Database
  main: Main
  now: number
  /** Lets work go on after the answer, or after the page is closed. For half a minute, and nothing says that it will. */
  later(work: Promise<unknown>): void
}
export interface Answer {
  status: number
  body?: object
}

export const INVITED = 10 * 60_000
const MAX_BODY = 10_000
const problem = (status: number, words: string): Answer => ({status, body: {problem: words}})
const STRANGER = problem(403, 'This passkey isn’t one of those that may do this.')
const LATE = problem(403, 'That took more than five minutes, so it no longer counts. Please try again.')
const NO_INVITATION = problem(403, 'This link was used, or it’s older than ten minutes. Please make a new one.')

const fields = (value: unknown) => (typeof value === 'object' && value !== null ? value as Record<string, unknown> : {})
export const hashOf = async (code: string): Promise<string> => toBase64Url(await sha256(toBytes(code)))
/** What to call a device. By its browser's word, but in ours. */
const nameOf = (agent: string) => ['iPhone', 'iPad', 'Mac', 'Android', 'Windows', 'Linux'].find(name => agent.includes(name)) ?? 'some device'

const isSame = (one: Approved, other: Approved) => one.pull === other.pull && one.sha === other.sha && one.changes === other.changes && one.words === other.words

const connect = ({page, db, main, now, later}: Door) => {
  const [store, orders] = [connectStore(db), connectOrders({db, main, now})]
  const {origin, hostname: host} = new URL(page)
  const place = {origin, host}
  const ask = async (action: Action) => toBase64Url(await createChallenge(await store.secret(), action, now))
  /** What was signed, if it's ours and in time. */
  const read = async (challenge: Bytes) => readChallenge(await store.secret(), challenge, now)

  const devices = async (self: string) => ({
    devices: await Promise.all((await store.devices()).map(async ({id, name, added_at: at}) => ({name, at, isThis: id === self, remove: await ask({do: 'remove', passkey: id})}))),
    invite: await ask({do: 'invite'}),
  })

  /** Somebody opened the page. They get what to read, and what to sign. */
  const open = async ({pull, code, devices: wantsDevices}: Record<string, unknown>): Promise<Answer> => {
    if (typeof code === 'string') {
      const invitation = await hashOf(code)
      return await store.isInvited(invitation, now) ? {status: 200, body: {challenge: await ask({do: 'add', invitation})}} : NO_INVITATION
    }
    if (wantsDevices === true) return {status: 200, body: {challenge: await ask({do: 'devices'})}}
    const found = Number.isSafeInteger(pull) ? await main.show(pull as number) : null
    if (!found) return problem(404, 'I know nothing about such a pull request.')
    const {view, approve} = found
    const isGoing = approve !== null && (await store.going(approve.pull)).some(one => isSame(one, approve))
    return {status: 200, body: {...view, isGoing, challenge: approve && await ask({do: 'merge', ...approve})}}
  }

  /** What has become of an approval, for the page that signed `challenge`. `isRead`: the owner has just read there why it
   *  wasn't merged, so the chat needn't say it. */
  const how = async ({challenge, isRead}: Record<string, unknown>): Promise<Answer> => {
    const bytes = typeof challenge === 'string' ? fromBase64Url(challenge) : null
    const asked = bytes && await readOurs(await store.secret(), bytes)
    const row = asked && await store.approval(asked.once)
    if (!row) return {status: 404}
    if (isRead === true) await store.heard(row.once, now)
    return {status: 200, body: {isOver: row.ended_at !== null, problem: row.words}}
  }

  /** A passkey signed something: that is done, and nothing else that the page may say. */
  const act = async (answer: Record<string, unknown>): Promise<Answer> => {
    const device = typeof answer.id === 'string' ? await store.device(answer.id) : null
    const signed = device && await readSigned(place, device, answer)
    if (!signed) return STRANGER
    const asked = await read(signed)
    if (!asked) return LATE
    const {action, once, until} = asked
    if (action.do === 'merge') {
      const {pull, sha, changes, words} = action
      const row = await store.use(once, until, now, {approved: {pull, sha, changes, words}, passkey: device.id})
      if (!row) return LATE
      later(orders.work(row, device, false))
      return {status: 202, body: {}}
    }
    if (!await store.use(once, until, now)) return LATE
    switch (action.do) {
      case 'devices': return {status: 200, body: await devices(device.id)}
      case 'invite': {
        const code = toBase64Url(crypto.getRandomValues(new Uint8Array(32)))
        await store.invite(await hashOf(code), now + INVITED, device.id)
        return {status: 200, body: {link: `${page}add#${code}`}}
      }
      case 'remove': {
        const name = (await store.device(action.passkey))?.name
        const said = await store.remove(action.passkey, once, `One of your devices can no longer merge: ${name}. ${device.name} removed it.`, now)
        if (said) await orders.tellSoon(said)
        return {status: 200, body: device.id === action.passkey ? {devices: []} : await devices(device.id)}
      }
      case 'add': return STRANGER // it needs a new passkey
    }
  }

  const add = async ({code, answer}: Record<string, unknown>, agent: string): Promise<Answer> => {
    const made = await readNew(place, fields(answer))
    if (typeof code !== 'string' || !made) return problem(400, 'This device made a passkey of a kind that I can’t check.')
    const [asked, invitation, name] = [await read(made.challenge), await hashOf(code), nameOf(agent)]
    if (!asked) return LATE
    // Before noting that it was used: anyone can come this far, and must not get to fill the database.
    if (asked.action.do !== 'add' || asked.action.invitation !== invitation || !await store.isInvited(invitation, now)) return NO_INVITATION
    if (!await store.use(asked.once, asked.until, now)) return LATE
    // First, so that none gets in unnoticed. Meanwhile the invitation may be used or taken back, so that's asked again.
    await main.tell(`added-${asked.once}`, `A new device can merge now: ${name}. If that wasn’t you, remove it here: ${page}devices`)
    return await store.add({...made.passkey, name, added_at: now}, invitation) ? {status: 200, body: {}} : NO_INVITATION
  }
  return {open, how, act, add}
}

/** Every minute: goes on with what was approved and got cut off, and says what the owner hasn't heard. Whether there was
 *  something to merge: that asks GitHub so much that nothing else fits into the same call. */
export const workOnLeft = (door: Door): Promise<boolean> => connectOrders(door).workOnLeft()

/** `path`: what comes after the page's address. */
export const knock = async (door: Door, path: string, request: Request): Promise<Answer> => {
  // Browsers always send Origin with a POST, so no other site can act through somebody's browser.
  if (request.method !== 'POST' || request.headers.get('origin') !== new URL(door.page).origin) return {status: 404}
  const text = await request.text()
  if (text.length > MAX_BODY) return {status: 413}
  let body: Record<string, unknown>
  try {
    body = fields(JSON.parse(text))
  } catch {
    return {status: 400}
  }
  const {open, how, act, add} = connect(door)
  const answer = async (): Promise<Answer> => {
    switch (path) {
      case 'open': return open(body)
      case 'how': return how(body)
      case 'act': return act(body)
      case 'add': return add(body, request.headers.get('user-agent') ?? '')
      default: return {status: 404}
    }
  }
  const answered = answer()
  door.later(answered.catch(() => {})) // whoever asked hears of it
  return answered
}
