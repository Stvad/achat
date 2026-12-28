// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {createWorld, FRIEND, OWNER, type World} from './world.testing'

const MINUTE = 60 * 1000
let world: World
beforeEach(() => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  world = createWorld()
  vi.stubGlobal('fetch', world.fakeFetch)
})
afterEach(() => vi.useRealTimers())

const pass = (minutes: number) => vi.setSystemTime(Date.now() + minutes * MINUTE)
const inThread = (thread: string) => ({'m.relates_to': {rel_type: 'm.thread', event_id: thread, is_falling_back: true, 'm.in_reply_to': {event_id: thread}}})
/** One without words, as achat sends all but the last of several. */
const show = (name: string, more: object = {}, sender = OWNER) => world.put(sender, {msgtype: 'm.image', body: `${name}.png`, filename: `${name}.png`, url: `mxc://x/${name}`, ...more})
const ask = (name: string, more: object = {}) => world.write(OWNER, '@Claude move these', {msgtype: 'm.image', filename: `${name}.png`, url: `mxc://x/${name}`, ...more})
/** The addresses of the pictures that the latest session can ask for with its request. */
const passedOn = () => (world.briefs.at(-1)!.pictures as number[] | undefined ?? []).map(id => (world.rows('SELECT id, url FROM claude_pictures') as {id: number; url: string}[]).find(row => row.id === id)!.url.slice('mxc://x/'.length))

describe('several pictures with one caption', () => {
  it('all go along, in order, and Claude says how many', async () => {
    show('one')
    show('two')
    const {id} = await ask('three')
    expect(world.briefs).toMatchObject([{request: '@Claude move these', pictures: [1, 2, 3]}])
    expect(passedOn()).toEqual(['one', 'two', 'three'])
    expect(world.last().body).toContain('3 pictures')
    await world.push(id)
    expect(world.sent).toHaveLength(1)
  })

  it('wait for the owner like one', async () => {
    show('one')
    await ask('two')
    expect(world.rows('SELECT look_because FROM claude_runs')).toEqual([{look_because: expect.stringContaining('picture')}])
  })

  it('are found though others write, somebody writes in a thread, or something is edited or deleted meanwhile', async () => {
    const other = world.put(OWNER, {msgtype: 'm.text', body: 'hi'})
    show('one')
    world.put(FRIEND, {msgtype: 'm.text', body: 'nice'})
    show('theirs', {}, FRIEND)
    world.put(OWNER, {msgtype: 'm.text', body: 'elsewhere', ...inThread(other)})
    show('elsewhere', inThread(other))
    world.put(OWNER, {msgtype: 'm.text', body: '* hello', 'm.relates_to': {rel_type: 'm.replace', event_id: other}})
    world.put(OWNER, {})
    world.put(OWNER, {'m.relates_to': {rel_type: 'm.annotation', event_id: other, key: '❤️'}}, 'm.reaction')
    pass(4)
    await ask('two')
    expect(passedOn()).toEqual(['one', 'two'])
  })

  it.each([
    ['that something else came after', () => { show('old'); world.put(OWNER, {msgtype: 'm.text', body: 'hi'}) }],
    ['that a location came after', () => { show('old'); world.put(OWNER, {msgtype: 'm.location', body: 'here'}) }],
    ['with words of its own', () => { show('old', {body: 'my cat'}) }],
    ['from long before', () => { show('old'); pass(6) }],
  ])('leave out a picture %s', async (_, before) => {
    before()
    await ask('one')
    expect(passedOn()).toEqual(['one'])
    expect(world.last().body).not.toContain('pictures')
  })

  it('leave out what was sent more than five minutes before the words, whatever came in between', async () => {
    show('old')
    pass(3)
    show('one')
    pass(3)
    await ask('two')
    expect(passedOn()).toEqual(['one', 'two'])
  })

  it('take no more questions to the database than one', async () => {
    const asked = async (pictures: number) => {
      world = createWorld()
      vi.stubGlobal('fetch', world.fakeFetch)
      for (let i = 1; i < pictures; i++) show(`p${i}`)
      const before = world.queries()
      await ask('last')
      expect(passedOn()).toHaveLength(pictures)
      return world.queries() - before
    }
    expect(await asked(30)).toBe(await asked(2)) // Cloudflare allows 50 for one message
  })

  it('are counted once if they’re the same', async () => {
    show('one')
    show('one')
    await ask('two')
    expect(passedOn()).toEqual(['one', 'two'])
    expect(world.last().body).toContain('2 pictures')
    expect(world.last().body).not.toContain('can’t open')
  })

  it('are counted in the first answer when it has to be sent again', async () => {
    show('one', {msgtype: 'm.video'})
    show('two')
    world.refusesMessages = 1
    const {id, status} = await ask('three')
    expect([status, world.sent]).toEqual([502, []])
    await world.push(id)
    expect(world.briefs).toHaveLength(1)
    expect(world.last().body).toMatch(/On it.*2 pictures.*can’t open 1 of the 3/s)
  })

  it('answer what the first one answers, and begin with that one', async () => {
    const idea = world.put(FRIEND, {msgtype: 'm.text', body: 'These are in the way'})
    show('old')
    show('one', {'m.relates_to': {'m.in_reply_to': {event_id: idea}}})
    await ask('two')
    expect(world.briefs[0]).toMatchObject({refers_to: ['(by somebody else) These are in the way']})
    expect(passedOn()).toEqual(['one', 'two'])
    expect(world.rows('SELECT look_because FROM claude_runs')).toEqual([{look_because: expect.stringContaining('somebody else’s words')}])
  })

  it('leave out what came before one that answers something itself', async () => {
    const idea = world.put(FRIEND, {msgtype: 'm.text', body: 'This is in the way'})
    show('old')
    await ask('one', {'m.relates_to': {'m.in_reply_to': {event_id: idea}}})
    expect(passedOn()).toEqual(['one'])
  })

  it('go on with the task that the first one answers', async () => {
    const {id} = await world.write(OWNER, '@Claude show the weekday')
    await world.session({state: 'leaving'})
    show('one', {'m.relates_to': {'m.in_reply_to': {event_id: world.sent[0].id}}})
    await ask('two')
    expect(world.briefs[1]).toMatchObject({earlier_requests_in_this_thread: [{request: '@Claude show the weekday'}]})
    expect(world.last().content).toMatchObject(inThread(id))
  })

  it('reach a session at work once each', async () => {
    const {id} = await world.write(OWNER, '@Claude show the weekday')
    const send = async (name: string, more: object = {}) => world.push(show(name, {...inThread(id), ...more}))
    await send('one')
    await send('two')
    expect(world.requested.filter(request => request.includes('/context/'))).toEqual([])
    await send('three', {body: '@Claude like these'})
    expect(await world.session()).toMatchObject({follow_ups: [{pictures: [1]}, {pictures: [2]}, {text: '@Claude like these\n(a picture)', pictures: [3]}]})
  })

  it('all go along in the thread after its session has ended, too', async () => {
    const {id} = await world.write(OWNER, '@Claude show the weekday')
    await world.session({state: 'leaving'})
    await world.push(show('one', inThread(id)))
    await ask('two', inThread(id))
    expect(passedOn()).toEqual(['one', 'two'])
  })

  it('all go along then, too, when the first one answers somebody else', async () => {
    const {id} = await world.write(OWNER, '@Claude show the weekday')
    await world.session({state: 'leaving'})
    const {id: idea} = await world.write(FRIEND, 'like this?', inThread(id))
    await world.push(show('one', {'m.relates_to': {rel_type: 'm.thread', event_id: id, 'm.in_reply_to': {event_id: idea}}}))
    await ask('two', inThread(id))
    expect(passedOn()).toEqual(['one', 'two'])
    expect(world.briefs[1]).toMatchObject({refers_to: ['@Claude show the weekday', '(by somebody else) like this?']})
  })

  it('are looked for again if the homeserver fails, and no session starts before that', async () => {
    show('one')
    vi.stubGlobal('fetch', (url: string, init?: RequestInit) => (url.includes('/context/') ? Promise.resolve(new Response('{}', {status: 500})) : world.fakeFetch(url, init)))
    const {id, status} = await ask('two')
    expect([status, world.briefs]).toEqual([502, []])
    vi.stubGlobal('fetch', world.fakeFetch)
    await world.push(id)
    expect(passedOn()).toEqual(['one', 'two'])
  })

  it('aren’t looked for when nobody asked with a picture', async () => {
    show('one')
    await world.write(OWNER, '@Claude show the weekday')
    expect(world.requested.filter(request => request.includes('/context/'))).toEqual([])
    expect(world.briefs[0]).not.toHaveProperty('pictures')
  })
})

describe('files', () => {
  const file = (more: object) => ({msgtype: 'm.file', filename: 'one.png', url: 'mxc://x/one', ...more})

  it.each(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])('are passed on if they’re a picture (%s)', async mimetype => {
    await world.write(OWNER, '@Claude move this', file({info: {mimetype}}))
    expect(passedOn()).toEqual(['one'])
    expect(world.last().body).not.toContain('can’t open')
  })

  it.each([
    ['m.file', {mimetype: 'application/pdf'}, 'file'], ['m.file', {mimetype: 'image/svg+xml'}, 'file'], ['m.file', undefined, 'file'], ['m.video', {mimetype: 'video/mp4'}, 'video'],
  ])('are named if they can’t be (%s, %o)', async (msgtype, info, kind) => {
    await world.write(OWNER, '@Claude move this', file({msgtype, info}))
    expect(world.briefs[0]).toMatchObject({request: `@Claude move this\n(a ${kind} that achat couldn’t pass on)`})
    expect(world.briefs[0]).not.toHaveProperty('pictures')
    expect(world.last().body).toContain(`I can’t open the ${kind}`)
  })

  it('are named in a thread, and when a request answers one', async () => {
    const {id} = await world.write(OWNER, '@Claude show the weekday')
    await world.write(OWNER, 'one.pdf', {...file({filename: 'one.pdf'}), ...inThread(id)})
    expect(world.last().body).toContain('can’t open the file')
    expect(await world.session()).toMatchObject({follow_ups: [{text: '(a file that achat couldn’t pass on)'}]})
    const video = world.put(OWNER, file({msgtype: 'm.video', body: 'one.mp4', filename: 'one.mp4'}))
    await world.write(OWNER, '@Claude like this', {'m.relates_to': {'m.in_reply_to': {event_id: video}}})
    expect(world.last().body).toContain('can’t open the video')
  })

  it('are said to be missing once, and not again with each request after that in the thread', async () => {
    const {id} = await world.write(OWNER, '@Claude like this', file({msgtype: 'm.video'}))
    await world.session({state: 'leaving'})
    await world.write(OWNER, '@Claude in blue', inThread(id))
    expect(world.briefs[1]).toMatchObject({request: '@Claude in blue', earlier_requests_in_this_thread: [{request: '@Claude like this\n(a video that achat couldn’t pass on)'}]})
  })

  it('are counted when some of several can’t be opened', async () => {
    show('one')
    show('two', {msgtype: 'm.video'})
    show('three', {url: undefined, file: {url: 'mxc://x/three'}})
    await ask('four')
    expect(passedOn()).toEqual(['one', 'four'])
    expect(world.last().body).toMatch(/2 pictures.*can’t open 2 of the 4/s)
    expect(world.briefs[0]).toMatchObject({request: '@Claude move these\n(2 files that achat couldn’t pass on)'})
  })

  it('are all said to be missing if none can be opened', async () => {
    show('one', {msgtype: 'm.video'})
    await ask('two', {msgtype: 'm.video'})
    expect(world.last().body).toMatch(/\nI can’t open 2 of the 2 files/)
  })

  it('of no kind that there is break nothing', async () => {
    const odd = {toString: 1, valueOf: 1}
    for (const [i, more] of [{msgtype: 'constructor'}, {msgtype: odd}, {msgtype: 'm.file', info: {mimetype: odd}}].entries()) {
      const answered = world.put(OWNER, {...file({}), ...more})
      expect(await world.write(OWNER, '@Claude move this', {'m.relates_to': {'m.in_reply_to': {event_id: answered}}})).toMatchObject({status: 200})
      expect(world.briefs).toHaveLength(i + 1)
      expect(world.last().body).not.toContain('function')
    }
  })

  it('without a word to Claude are left alone in the room', async () => {
    await world.write(OWNER, 'one.pdf', file({filename: 'one.pdf'}))
    expect([world.sent, world.briefs]).toEqual([[], []])
  })
})
