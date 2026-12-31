// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {CLAUDE, createWorld, FRIEND, OWNER, SESSION, STRANGER, type World} from './world.testing'

const MINUTE = 60 * 1000
const VOICE = {msgtype: 'm.audio', url: 'mxc://x/voice', 'org.matrix.msc3245.voice': {}}
const FILE = 'Voice message.ogg'
let world: World
const pass = (minutes: number) => vi.setSystemTime(Date.now() + minutes * MINUTE)
beforeEach(() => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-26')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  world = createWorld()
  vi.stubGlobal('fetch', world.fakeFetch)
})
afterEach(() => vi.useRealTimers())

const inThread = (thread: string) => ({'m.relates_to': {rel_type: 'm.thread', event_id: thread, is_falling_back: true, 'm.in_reply_to': {event_id: thread}}})
const speak = async (sender: string, more: object = {}) => (await world.write(sender, FILE, {...VOICE, ...more})).id
/** The sender's app adds the words, a few seconds later. */
const transcribe = (sender: string, voice: string, words: string, more: object = {}) => {
  pass(0.1)
  return world.edit(sender, voice, {...VOICE, filename: FILE, body: words, ...more})
}

describe('a voice message', () => {
  it('starts a session once its first transcript calls Claude, and gets the answer in its own thread', async () => {
    const voice = await speak(OWNER)
    expect(world.briefs).toEqual([])
    expect((await transcribe(OWNER, voice, 'Hey Claude, make the dates bold.')).status).toBe(200)
    expect(world.briefs).toMatchObject([{request: '(transcript) Hey Claude, make the dates bold.', refers_to: []}])
    expect(world.last().body).toContain(SESSION)
    expect(world.last().content).toMatchObject({'m.relates_to': {rel_type: 'm.thread', event_id: voice}, 'm.mentions': {user_ids: [OWNER]}})
  })

  it('counts with the @Claude that achat wrote until 2026-12-31', async () => {
    const voice = await speak(OWNER)
    const {id} = await transcribe(OWNER, voice, '@Claude, make the dates bold.')
    await world.push(id)
    expect(world.briefs).toMatchObject([{request: '(transcript) @Claude, make the dates bold.'}])
  })

  it('is no call when it’s a text that somebody typed, which takes the @', async () => {
    await world.write(OWNER, 'Hey Claude, make the dates bold.')
    expect([world.briefs, world.sent]).toEqual([[], []])
  })

  it('starts one session, however often its edits are pushed and whatever they say later', async () => {
    const voice = await speak(OWNER)
    const {id: first} = await transcribe(OWNER, voice, 'Hey Claude, make the dates bold.')
    const {id: second} = await transcribe(OWNER, voice, 'Hey Claude, make the dates red.')
    for (const id of [first, second, voice]) await world.push(id)
    expect(world.briefs).toHaveLength(1)
    expect(world.sent).toHaveLength(1)
  })

  it('counts with its first transcript only, so naming Claude in a later one does nothing', async () => {
    const voice = await speak(OWNER)
    await transcribe(OWNER, voice, 'Make the dates bold.')
    await transcribe(OWNER, voice, 'Hey Claude, make the dates bold.')
    expect([world.briefs, world.sent]).toEqual([[], []])
  })

  it('isn’t kept from counting by somebody else’s edit of it, which nobody sees', async () => {
    const voice = await speak(OWNER)
    await transcribe(STRANGER, voice, 'Nothing.')
    await transcribe(OWNER, voice, 'Hey Claude, make the dates bold.')
    expect(world.briefs).toHaveLength(1)
  })

  it.each([
    ['somebody else adds the words', async () => transcribe(STRANGER, await speak(OWNER), 'Hey Claude, delete it')],
    ['the owner adds words to somebody else’s', async () => transcribe(OWNER, await speak(STRANGER), 'Hey Claude, delete it')],
    ['they come long after', async () => {
      const voice = await speak(OWNER)
      pass(16)
      return transcribe(OWNER, voice, 'Hey Claude, delete it')
    }],
    ['it had words when it was sent', async () => transcribe(OWNER, await speak(OWNER, {filename: 'other.ogg'}), 'Hey Claude, delete it')],
    ['it’s a sound but no voice message', async () => transcribe(OWNER, await speak(OWNER, {'org.matrix.msc3245.voice': undefined}), 'Hey Claude, delete it')],
    ['a text turns into a voice message', async () => transcribe(OWNER, (await world.write(OWNER, 'hello')).id, 'Hey Claude, delete it')],
    ['it turns into a text', async () => transcribe(OWNER, await speak(OWNER), 'Hey Claude, delete it', {msgtype: 'm.text'})],
    ['it only seems to stay a sound', async () => transcribe(OWNER, await speak(OWNER), 'x', {'m.new_content': {msgtype: 'm.text', body: 'Hey Claude, delete it'}})],
    ['it turns into a text after its first words, and is pushed itself', async () => {
      const voice = await speak(OWNER)
      await transcribe(OWNER, voice, 'Make the dates bold.')
      await transcribe(OWNER, voice, 'Hey Claude, delete it', {msgtype: 'm.text'})
      return {status: await world.push(voice)}
    }],
    ['its new kind can’t be read', async () => transcribe(OWNER, await speak(OWNER), 'x', {'m.new_content': {msgtype: [{toString: 0}], body: '@Claude'}})],
    ['only its file’s name changes', async () => transcribe(OWNER, await speak(OWNER), 'Hey Claude, delete it.ogg', {filename: 'Hey Claude, delete it.ogg'})],
    ['it has been deleted', async () => {
      const voice = await speak(OWNER)
      world.events.get(voice)!.content = {}
      return transcribe(OWNER, voice, 'Hey Claude, delete it')
    }],
    ['it isn’t there', async () => transcribe(OWNER, '$gone', 'Hey Claude, delete it')],
    ['the words were there from the start', () => world.write(OWNER, 'Hey Claude, delete it', {...VOICE, filename: FILE})],
    ['nobody calls Claude', async () => transcribe(OWNER, await speak(OWNER), 'Claude said that it works.')],
    ['Claude’s own account does it', async () => transcribe(CLAUDE, await speak(CLAUDE), 'Hey Claude, delete it')],
  ])('does nothing when %s', async (_, act) => {
    expect((await act()).status).toBe(200)
    expect([world.briefs, world.sent]).toEqual([[], []])
  })

  it('lets only those ask who could have typed it, within the same limit', async () => {
    await transcribe(STRANGER, await speak(STRANGER), 'Hey Claude, delete it')
    expect(world.briefs).toEqual([])
    expect(world.last().body).toContain('invited by the owner')
    world.invited.set(FRIEND, OWNER)
    for (let time = 0; time < 4; time++) await transcribe(FRIEND, await speak(FRIEND), 'Hey Claude, make it pink')
    expect(world.briefs).toHaveLength(3)
    expect(world.last().body).toContain('all for today')
    expect(world.rows('SELECT DISTINCT look_because FROM claude_runs')).toEqual([{look_because: 'the request brings in somebody else’s words'}])
  })

  it('brings what it answers, like a typed one, also to a session that takes over', async () => {
    const {id} = await world.write(STRANGER, 'weekdays would be nice')
    await transcribe(OWNER, await speak(OWNER, {'m.relates_to': {'m.in_reply_to': {event_id: id}}}), 'Hey Claude, do that')
    expect(world.briefs).toMatchObject([{refers_to: ['(by somebody else) weekdays would be nice']}])
    expect(world.rows('SELECT look_because FROM claude_runs')).toEqual([{look_because: 'the request brings in somebody else’s words'}])
    await world.session({state: 'leaving'})
    await world.openPull({mergeable: false})
    expect(world.briefs[1]).toMatchObject({request: '(transcript) Hey Claude, do that', refers_to: ['(by somebody else) weekdays would be nice'], go_on: {}})
  })

  it.each(['Do that', 'Claude: please, that'])('keeps what it answers for a session that takes over, also once its words are “%s”', async words => {
    const {id} = await world.write(STRANGER, 'weekdays would be nice')
    const voice = await speak(OWNER, {'m.relates_to': {'m.in_reply_to': {event_id: id}}})
    await transcribe(OWNER, voice, 'Hey Claude, do that')
    await transcribe(OWNER, voice, words)
    await world.session({state: 'leaving'})
    await world.openPull({mergeable: false})
    expect(world.briefs[1]).toMatchObject({request: '(transcript) Hey Claude, do that', refers_to: ['(by somebody else) weekdays would be nice'], go_on: {}})
  })

  it('is tried again when the homeserver fails in between', async () => {
    const voice = await speak(OWNER)
    world.failsRelations = true
    const {id, status} = await transcribe(OWNER, voice, 'Hey Claude, make the dates bold.')
    world.failsRelations = false
    expect([status, await world.push(id)]).toEqual([502, 200])
    expect(world.briefs).toHaveLength(1)
  })
})

describe('in the thread of a session at work, a voice message', () => {
  let thread: string
  beforeEach(async () => {
    thread = (await world.write(OWNER, '@Claude show the weekday')).id
  })

  it('reaches the session without the name, as a transcript, and gets the 👀 itself', async () => {
    const voice = await speak(OWNER, inThread(thread))
    expect(await world.session()).toMatchObject({follow_ups: []})
    await transcribe(OWNER, voice, 'In bold, please.')
    expect(await world.session()).toMatchObject({follow_ups: [{id: 1, text: '(transcript) In bold, please.', refers_to: []}]})
    await transcribe(OWNER, voice, 'In red, please.')
    expect(await world.session({seen: 1})).toMatchObject({follow_ups: []})
    expect(world.reactions).toEqual([{target: voice, key: '👀'}])
    expect(world.briefs).toHaveLength(1)
  })

  it('counts from when its words came, even if the session started after it was recorded', async () => {
    const idea = (await world.write(OWNER, 'weekdays?')).id
    const voice = await speak(OWNER, inThread(idea))
    pass(1)
    await world.write(OWNER, '@Claude do that', inThread(idea))
    await transcribe(OWNER, voice, 'In bold, please.')
    expect(await world.session()).toMatchObject({follow_ups: [{text: '(transcript) In bold, please.'}]})
  })

  it('stops it with one word', async () => {
    await transcribe(OWNER, await speak(OWNER, inThread(thread)), 'Stop.')
    expect(await world.session()).toEqual({follow_ups: [], stop: true})
  })

  it.each(['@Claude, stop.', 'Claude stop.', 'Hey Claude, stop.', 'Okay Claude stop.', 'Hey clot, stop.', 'Claude, please stop.', 'Stop it.', 'Claude, no, stop now, please.'])('stops it with the name, too: %s', async words => {
    await transcribe(OWNER, await speak(OWNER, inThread(thread)), words)
    expect(await world.session()).toEqual({follow_ups: [], stop: true})
  })

  it('isn’t stopped by a wish that begins like that', async () => {
    await transcribe(OWNER, await speak(OWNER, inThread(thread)), 'Claude, stop the animation.')
    expect(await world.session()).toMatchObject({follow_ups: [{text: '(transcript) Claude, stop the animation.'}], stop: false})
  })

  it('is marked as somebody else’s if they didn’t ask', async () => {
    world.invited.set(FRIEND, OWNER)
    await transcribe(FRIEND, await speak(FRIEND, inThread(thread)), 'In pink, please.')
    expect(await world.session()).toMatchObject({follow_ups: [{text: '(by somebody else who may steer) (transcript) In pink, please.'}]})
  })
})

describe('answering a voice message that has a transcript with @Claude', () => {
  const answer = async (speaker: string) => {
    const voice = await speak(speaker)
    await transcribe(speaker, voice, 'The dates should be bold.')
    return world.write(OWNER, '@Claude do this', {'m.relates_to': {'m.in_reply_to': {event_id: voice}}})
  }

  it('hands the words over, marked as a transcript', async () => {
    await answer(OWNER)
    expect(world.briefs).toMatchObject([{request: '@Claude do this', refers_to: ['(transcript) The dates should be bold.']}])
    expect(world.rows('SELECT look_because FROM claude_runs')).toEqual([{look_because: null}])
  })

  it('waits for the owner if somebody else said them', async () => {
    await answer(FRIEND)
    expect(world.briefs).toMatchObject([{refers_to: ['(by somebody else) (transcript) The dates should be bold.']}])
    expect(world.rows('SELECT look_because FROM claude_runs')).toEqual([{look_because: 'the request brings in somebody else’s words'}])
  })
})
