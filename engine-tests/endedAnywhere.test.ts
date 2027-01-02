// achat ends at any of the engine's writes while something is being sent, again and again, and nobody opens a chat afterwards. What's known to go
// wrong has tests of its own in endedHalfway.test.ts. To try more than here, give each seed a process of its own, because all engines of one add up in its memory:
// FUZZ_SEED=1 pnpm test:engine endedAnywhere (docs/fuzzing.md)
import fc from 'fast-check'
import {expect, onTestFinished, vi} from 'vitest'
import {fuzz} from '../src/fuzz.testing.ts'
import {pause, soon, type Started} from './achat.ts'
import {fileOf, sendingFiles, sendPhoto} from './sendingFiles.ts'
import {eventsIn} from './shared.ts'
import {DATABASES} from './storage.ts'

const WAYS = ['the system ends it', 'somebody closes it', 'another tab takes over'] as const
const WHAT = ['a text', 'a file', 'a photo', 'a reply', 'a change', 'a reaction'] as const
const EMOJI = ['❤️', '👍', '🎉', '😂']
/** The `at`th write since something was sent, or since the last start: of all, or only of those about what waits to be sent. `isOffline`: the next start has no
 *  connection at first. */
const moment = fc.oneof(fc.record({of: fc.constant('all' as const), at: fc.integer({min: 1, max: 40})}), fc.record({of: fc.constant('what waits' as const), at: fc.integer({min: 1, max: 10})}))
const ending = fc.record({moment, how: fc.constantFrom(...WAYS), isOffline: fc.boolean()})
const sent = fc.record({chat: fc.nat(1), what: fc.constantFrom(...WHAT), isAlone: fc.boolean(), endings: fc.array(ending, {maxLength: 3})})
const NEVER = {of: 'all', at: Infinity} as const
type What = typeof WHAT[number]

const phone = async () => {
  const all = await sendingFiles()
  let [writes, isCounted, onWrite] = [Infinity, (tables: string[]) => tables.length > 0, () => {}]
  const {transaction} = DATABASES.IDBDatabase!.prototype as IDBDatabase
  const writing = vi.spyOn(DATABASES.IDBDatabase!.prototype as IDBDatabase, 'transaction').mockImplementation(function (this: IDBDatabase, stores, ...how) {
    if (how[0] === 'readwrite' && this.name.startsWith('achat-account-') && isCounted([stores].flat() as string[]) && --writes === 0) onWrite()
    return transaction.call(this, stores, ...how)
  })
  onTestFinished(() => writing.mockRestore())
  return {...all, onWrite: ({of, at}: {of: 'all' | 'what waits'; at: number}, act: () => void) => {
    [writes, isCounted, onWrite] = [at, tables => of === 'all' || tables.some(name => name.endsWith('send_queue')), act]
  }}
}
let ready: ReturnType<typeof phone> | undefined
let rooms = 0

fuzz('sends everything once, in whatever moment achat ends', 4, fc.asyncProperty(fc.array(sent, {minLength: 1, maxLength: 4}), async all => {
  const {openList, newRoom, alice, bob, onWrite, phone: {network}} = await (ready ??= phone())
  const chats = await Promise.all([1, 2].map(async () => {
    const {id, say} = await newRoom(`Room ${++rooms}`)
    const root = await say('what about the trip?')
    const {event_id: mine} = await alice.sendTextMessage(id, 'my old words')
    return {room: id, root, mine}
  }))
  const inChats = () => chats.flatMap(({room}) => eventsIn(bob, room))
  /** How many of them Bob can read or see. */
  const got = (name: string) => {
    const [nr, what] = [Number(name.split(':')[0]), name.slice(name.indexOf(' ') + 1) as What]
    const {room, root, mine} = chats[all[nr]?.chat ?? 0]!
    if (what === 'a reaction') {
      const ones = bob.getRoom(room)!.relations.getChildEventsForEvent(root, 'm.annotation', 'm.reaction')?.getRelations() ?? []
      return ones.filter(event => !event.isRedacted() && event.getRelation()?.key === EMOJI[nr]).length
    }
    // A later change takes the place of an earlier one.
    if (what === 'a change') return Number((inChats().find(event => event.getId() === mine)?.replacingEvent()?.getContent()['m.new_content'] as {body?: string} | undefined)?.body === name)
    return inChats().filter(event => !event.isRedacted() && event.getContent().body === name).length
  }
  const open = async (isOffline = false) => {
    if (isOffline) network.setOnline(false)
    const achat = await openList()
    if (isOffline) setTimeout(() => network.setOnline(true), 300)
    await Promise.all(chats.map(({room}) => achat.untilItHas(room)))
    return achat
  }
  /** From then on it's achat's to do. Before, the person still has it in the text box. */
  const taken = new Set<string>()
  const act = async ({engine, chat}: Started, {chat: nr, what}: {chat: number; what: What}, name: string) => {
    const {room, root, mine} = chats[nr]!
    const find = (is: (message: ReturnType<typeof chat.messages>[number]) => boolean) => soon(() => {
      const message = chat.messages(room).find(is)
      if (!message) throw new Error('It isn’t loaded')
      return message
    })
    if (what === 'a file') await chat.attachments.send(room, {file: fileOf(name, 500)})
    else if (what === 'a photo') await sendPhoto({engine}, room, name)
    else if (what === 'a reply') await chat.threads.in(room, root).sendText(room, {body: name})
    else if (what === 'a change') await chat.changes.edit(await find(({eventId}) => eventId === mine), {body: name})
    else if (what === 'a reaction') await chat.reactions.toggle(await find(({eventId}) => eventId === root), EMOJI[Number(name[0])]!)
    else await chat.sendText(room, {body: name})
    taken.add(name)
  }
  const wrong = () => [...taken].filter(name => got(name) !== 1 && !isReplaced(name))
  /** By a later change of the same message. */
  const isReplaced = (name: string) => name.endsWith('a change') && [...taken].some(other => other > name && other.endsWith('a change') && all[Number(other[0])]!.chat === all[Number(name[0])]!.chat && got(other) === 1)
  const areRight = () => soon(() => expect(wrong(), 'all that it had taken is done').toEqual([]))

  let achat = await open()
  for (const [i, step] of all.entries()) {
    const {what, isAlone, endings: given} = step
    const endings = [...given] // used up below, and a case that fails is shown as it is
    const name = `${i}: ${what}`
    let next: ReturnType<typeof open> | undefined
    const arm = () => {
      const [ending] = endings.splice(0, 1)
      const over = Promise.withResolvers<void>()
      if (ending) onWrite(ending.moment, () => {
        const before = achat
        if (ending.how === 'the system ends it') before.cutOff()
        next = ending.how === 'somebody closes it' ? before.stop().then(() => open(ending.isOffline)) : open(ending.isOffline)
        over.resolve()
      })
      return over.promise
    }
    let over = arm()
    const acting = act(achat, step, name).catch(() => {}) // it can be refused while achat closes
    if (!isAlone && !given.length) continue // the next one comes right behind it
    for (;;) {
      // What wasn't taken needn't be done, but may.
      const done = Promise.race([acting, pause(1500)]).then(areRight)
      await Promise.race([over, done])
      onWrite(NEVER, () => {})
      if (!next) break
      achat = await next
      next = undefined
      over = arm()
    }
  }
  onWrite(NEVER, () => {})
  await achat.stop()
  achat = await open()
  await areRight()
  for (const {room} of chats) await achat.chat.sendText(room, {body: 'that’s all'})
  const last = () => inChats().filter(event => event.getContent().body === 'that’s all').length
  await soon(() => expect(last(), 'and both chats go on').toBe(2))
  expect(all.map(({what}, i) => `${i}: ${what}`).filter(name => got(name) > 1), 'nothing is there twice').toEqual([])
  await soon(() => expect(chats.flatMap(({room}) => achat.chat.messages(room)).filter(({status}) => status !== 'sent').map(({body}) => body), 'nothing says that it’s being sent').toEqual([]))
  await achat.stop()
}), {round: 110_000, one: 110_000})
