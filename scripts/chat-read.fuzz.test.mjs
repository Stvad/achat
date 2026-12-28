// @vitest-environment node
import fc from 'fast-check'
import {expect, vi} from 'vitest'
import {fuzz} from '@/fuzz.testing'
import {CLAUDE, createWorld, FRIEND, OWNER, ROOM, STRANGER} from '../worker/claude/world.testing'
import worker from '../worker/index'
import {fetchRoom, report} from './chat-read.mjs'

// Whatever people put into the room, and through the real Worker: each message is printed once, under
// who wrote it, and nothing that somebody else chose is outside of the marked lines.

const KEY = 'a-key-that-is-long-enough-to-be-one'
const HEADS = {[OWNER]: 'owner', [CLAUDE]: 'claude', [FRIEND]: `member ${FRIEND}`, [STRANGER]: `member ${STRANGER}`}
const TIME = String.raw`(\w{3} \d+, \d\d:\d\d|at an unknown time)`

const piece = fc.oneof(
  fc.constantFrom('\n', '\r', '\u2028', '\u2029', '\u0085', '\v', '\f', '\u001b[2J', '\u202e', '│ ', '━━ #1 ━━', '\nDec 25, 10:00  owner\n', '<b>', '</b>', '<br>', '&#10;', '@Claude', 'EVIL'),
  fc.string({unit: 'binary', maxLength: 6}))
const text = fc.array(piece, {maxLength: 6}).map(pieces => pieces.join(''))
const odd = fc.oneof(text, fc.constantFrom(null, 5, {}, [], undefined))
const content = fc.record({
  msgtype: fc.oneof({weight: 6, arbitrary: fc.constantFrom('m.text', 'm.notice', 'm.image')}, {weight: 1, arbitrary: odd}),
  body: fc.oneof({weight: 5, arbitrary: text}, {weight: 1, arbitrary: odd}),
  format: fc.constantFrom('org.matrix.custom.html', undefined), formatted_body: fc.option(odd, {nil: undefined}), filename: fc.option(text, {nil: undefined}),
})
const event = fc.record({
  who: fc.constantFrom(OWNER, CLAUDE, FRIEND, STRANGER), content, act: fc.constantFrom('say', 'say', 'say', 'thread', 'answer', 'edit', 'react', 'delete', 'odd relation'),
  pick: fc.nat(200), key: odd, at: fc.oneof({weight: 3, arbitrary: fc.constant(0)}, {weight: 1, arbitrary: fc.integer({min: -1e15, max: 1e15})}),
})

// A homeserver may give fewer at a time than it's asked for.
fuzz('prints each message once under who wrote it, and marks all that people chose', 60, fc.asyncProperty(fc.array(event, {maxLength: 25}), fc.integer({min: 2, max: 20}), async (steps, page) => {
  vi.spyOn(console, 'error').mockImplementation(() => {})
  const world = createWorld()
  vi.stubGlobal('fetch', async (address, init) => (address.startsWith('https://achat.x/')
    ? worker.fetch(new Request(address, {headers: init.headers}), {...world.env, CLAUDE_READ_KEY: KEY}) : world.fakeFetch(address.replace(/\blimit=\d+/, `limit=${page}`), init)))
  try {
    const written = [] // each message that should be printed
    for (const {who, content: given, act, pick, key, at} of steps) {
      const ids = [...world.events.keys()]
      const target = ids.length ? ids[pick % ids.length] : '$none'
      const relation = {
        thread: {rel_type: 'm.thread', event_id: target}, answer: {'m.in_reply_to': {event_id: target}}, edit: {rel_type: 'm.replace', event_id: target},
        react: {rel_type: 'm.annotation', event_id: target, key}, 'odd relation': key,
      }[act]
      const id = world.put(who, act === 'delete' ? {} : act === 'react' ? {'m.relates_to': relation} : JSON.parse(JSON.stringify({...given, ...(relation !== undefined && {'m.relates_to': relation})})), act === 'react' ? 'm.reaction' : 'm.room.message')
      // Only others can claim any time: the owner and Claude are on servers that we trust.
      if (at && who !== OWNER && who !== CLAUDE) world.events.get(id).origin_server_ts += at
      // Servers show no edits of others' messages, nor of deleted ones.
      if (act === 'edit' && world.events.get(target)?.sender === who && typeof world.events.get(target).content.msgtype === 'string') world.events.get(target).unsigned = {'m.relations': {'m.replace': {content: {'m.new_content': {msgtype: 'm.text', body: given.body}}, origin_server_ts: at}}}
      if (!['edit', 'react', 'delete'].includes(act) && typeof given.msgtype === 'string') written.push({id, who})
    }
    const room = await fetchRoom({app: 'https://achat.x', key: KEY, since: -Infinity})
    expect(room.messages.map(({id}) => id)).toEqual(written.map(({id}) => id))
    const lines = report(room, {since: -Infinity}).split('\n')
    if (!written.length) return void expect(lines).toEqual([expect.stringMatching(/^Nothing was written in the chat since /)])
    const heads = []
    for (const line of lines.slice(3)) {
      expect(line).not.toMatch(/\p{Cc}|\p{Zl}|\p{Zp}/u)
      if (line.startsWith('│ ') || line === '' || /^━━ no pull request ━━( \(began earlier\))?$/.test(line)) continue
      const [, , head] = new RegExp(`^${TIME}  (owner|claude|member @[a-z]+:x)(  \\(.*\\))?$`).exec(line) ?? []
      expect([line, head]).toEqual([line, expect.any(String)])
      expect(line).not.toContain('EVIL')
      heads.push(head)
    }
    expect(heads.sort()).toEqual(written.map(({who}) => HEADS[who]).sort())

    // A link to any of them prints all of its thread, and marks that one.
    const {id, thread} = room.messages[steps[0].pick % room.messages.length]
    const link = {room: ROOM, message: id}
    const linked = report(await fetchRoom({app: 'https://achat.x', key: KEY, since: Infinity, link}), {since: Infinity, link}).split('\n').filter(line => line && !line.startsWith('│ ')).slice(3)
    expect(linked).toHaveLength(1 + room.messages.filter(message => message.thread === thread).length)
    expect(linked.filter(line => line.includes('the link leads here'))).toHaveLength(1)
  } finally {
    vi.restoreAllMocks()
    vi.unstubAllGlobals()
  }
}))
