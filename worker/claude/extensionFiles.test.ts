// @vitest-environment node
import {createHash} from 'node:crypto'
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {CLAUDE, createWorld, FRIEND, OWNER, type World} from './world.testing'

const CODE = `/** @name Cake */\nexport default () => []\n// ☃ ${'x'.repeat(100_000)}\n`
const FIELD = 'dev.achat.extension.file'
const hash = createHash('sha256').update(CODE).digest('hex')
let world: World
beforeEach(() => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  world = createWorld()
  vi.stubGlobal('fetch', world.fakeFetch)
})
afterEach(() => vi.useRealTimers())

const inThread = (thread: string) => ({'m.relates_to': {rel_type: 'm.thread', event_id: thread, is_falling_back: true, 'm.in_reply_to': {event_id: thread}}})
const begin = async (who = OWNER) => {
  world.invited.set(FRIEND, OWNER)
  return (await world.write(who, '@Claude make me an extension with a cake')).id
}
const say = (extension: unknown, more: object = {}) => world.session({said: {id: 'one', text: 'Here is a **cake**.', extension, ...more}})

describe('an extension that a session answers with', () => {
  it('is a file in the thread, with its words and ours beside it, and goes on to the homeserver as it is', async () => {
    const thread = await begin()
    await say(await world.handIn(CODE))
    const {content, body} = world.last()
    const url = content.url as string
    expect(content).toMatchObject({msgtype: 'm.file', filename: 'Cake.js', info: {mimetype: 'text/javascript', size: Buffer.byteLength(CODE)}, [FIELD]: {hash, name: 'Cake'}, 'm.mentions': {user_ids: [OWNER]}, 'm.relates_to': {event_id: thread}})
    expect(Buffer.from(world.media[url.slice('mxc://'.length)]).toString()).toBe(CODE)
    expect(body).toBe(`│ Here is a **cake**.\n${OWNER} asked for this. Nobody has checked the code, so read it before you turn it on.`)
    expect(content.formatted_body).toContain('<blockquote>Here is a <strong>cake</strong>.</blockquote>')
  })

  it('says who is behind it also for somebody else', async () => {
    await begin(FRIEND)
    await say(await world.handIn(CODE))
    expect(world.last().body).toContain(`${FRIEND} asked for this. It follows their words`)
  })

  it('is posted though nobody is known to have asked for the turn', async () => {
    await begin()
    await say(undefined, {id: 'zero'})
    await say(await world.handIn(CODE), {asked: false})
    expect(world.last().content.msgtype).toBe('m.file')
  })

  it('is handed in only by a session at work, and only if it says how long it is', async () => {
    const thread = await begin()
    const refused = [await world.handIn(CODE, {key: 'f'.repeat(64)}), await world.handIn(CODE, {key: 'x'}), await world.handIn(CODE, {size: 0}), await world.handIn(CODE, {size: 50_000_001}), await world.handIn(CODE, {hash: 'x'})]
    await world.write(OWNER, 'stop', inThread(thread))
    refused.push(await world.handIn(CODE))
    expect([refused, world.media]).toEqual([[401, 400, 400, 400, 400, 401], {}])
  })

  it('isn’t posted if somebody says stop while it’s uploaded', async () => {
    const thread = await begin()
    world.whileUploading = () => world.write(OWNER, 'stop', inThread(thread))
    expect(await world.handIn(CODE)).toBe(401)
    expect(world.rows('SELECT * FROM claude_pictures')).toEqual([])
  })

  it('is one of twenty at most that a session hands in', async () => {
    await begin()
    const all = []
    for (let i = 0; i < 21; i++) all.push(typeof await world.handIn(`${CODE}${i}`))
    await say(await world.handIn(CODE))
    expect([all.filter(each => each === 'object').length, await world.handIn(CODE)]).toEqual([20, 429])
  })

  it('isn’t made up by what a session says: then only its words are posted, and that it’s missing', async () => {
    await begin()
    const good = await world.handIn(CODE) as {id: number}
    for (const [i, odd] of [{id: good.id + 1}, {id: String(good.id)}, {id: null, url: 'mxc://x/other', hash}, {size: 50_000_001}, {size: 0}, {start: 'export default 1'}, {start: 7}].entries()) {
      await say({...good, ...odd}, {id: `odd${i}`})
      expect(world.last().content).toMatchObject({msgtype: 'm.text', body: '│ (An extension belongs here, but it didn’t get through. Ask for it again.)\n│ \n│ Here is a **cake**.'})
      expect(world.last().content).not.toHaveProperty(FIELD)
    }
  })

  it('can be brought only by the session that handed it in, and once', async () => {
    const thread = await begin()
    const good = await world.handIn(CODE)
    await say(good)
    await say(good) // the answer got lost
    expect(world.bodies().filter(body => body.includes('a **cake**'))).toHaveLength(1)
    await say(good, {id: 'two'})
    expect(world.last().content.msgtype).toBe('m.text')
    const other = await world.handIn(CODE)
    await world.session({state: 'leaving'})
    await world.write(OWNER, '@Claude with candles', inThread(thread))
    await say(other, {id: 'three'})
    expect(world.last().content.msgtype).toBe('m.text')
  })

  it('leaves a question at the end of its words one that can be answered later', async () => {
    const thread = await begin()
    await say(await world.handIn(CODE), {text: 'Here is a cake. Should it have candles?'})
    await world.session({state: 'leaving'})
    expect(world.last().body).toContain('If you answer its question')
    await world.write(OWNER, 'yes, three', inThread(thread))
    expect(world.briefs).toHaveLength(2)
  })

  it('is there when its words are said once more, because they couldn’t be posted', async () => {
    await begin()
    const good = await world.handIn(CODE)
    world.failsPosts = true
    await say(good)
    world.failsPosts = false
    await say(good)
    expect(world.last().content).toMatchObject({msgtype: 'm.file', [FIELD]: {hash, name: 'Cake'}})
  })

  it('says that it’s missing also where such words wouldn’t be posted', async () => {
    await begin()
    await say(undefined, {id: 'zero'})
    await say('lost', {asked: false})
    expect(world.last().body).toContain('didn’t get through')
  })

  it('says that the homeserver takes none that large, which a session needn’t try again', async () => {
    await begin()
    world.takesNoFile = true
    expect(await world.handIn(CODE)).toBe(413)
  })

  it('can be had by the next session in the thread, and by nobody else', async () => {
    const thread = await begin()
    await say(await world.handIn(CODE))
    await world.session({state: 'leaving'})
    const before = world.briefs[0].chat_key
    await world.write(OWNER, '@Claude with candles', inThread(thread))
    const [{said_since: said}] = world.briefs[1].earlier_requests_in_this_thread as {said_since: object[]}[]
    expect(said).toEqual([{who: 'session', text: '(an extension, as a file: number 1)\nHere is a **cake**.', extensions: [1]}])
    const answer = await world.extension(1)
    expect([await answer.text(), answer.headers.get('achat-hash'), answer.headers.get('content-type')]).toEqual([CODE, hash, 'application/octet-stream'])
    expect((await world.extension(1, before)).status).toBe(200)
    expect([(await world.picture(1)).status, (await world.extension(2)).status, (await world.extension('1')).status, (await world.extension(1, 'x')).status]).toEqual([404, 404, 404, 404])
    await world.write(OWNER, '@Claude something else')
    expect((await world.extension(1)).status).toBe(404)
  })
})

describe('pictures of an extension that a session answers with', () => {
  const PICTURE = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3])
  const SHORT = '/** @name Cake */\nexport default () => []\n// End\n'
  const IN_TEXT = `Here is a cake.\n\`\`\`js\n${SHORT}\`\`\``
  const shown = () => (world.last().content[FIELD] as {pictures?: Record<string, unknown>[]} | undefined)?.pictures
  const all = async (count: number) => Promise.all(Array.from({length: count}, async (_, i) => ({...await world.handInPicture(new Uint8Array([...PICTURE, i])) as {id: number}, caption: `Cake ${i}`})))

  it('stand in its message, whether the code is a file or in the words, and go on to the homeserver as they are', async () => {
    await begin()
    const pictures = await all(2)
    await say(await world.handIn(CODE), {pictures})
    expect(world.last().content).toMatchObject({msgtype: 'm.file', [FIELD]: {hash, name: 'Cake'}})
    expect(shown()).toEqual(pictures.map(({id: _, ...about}) => ({...about, url: expect.stringMatching(/^mxc:/), mimetype: 'image/png'}))) // eslint-disable-line @typescript-eslint/no-unused-vars
    expect([...world.media[(shown()![1].url as string).slice('mxc://'.length)]]).toEqual([...PICTURE, 1])
    await say(undefined, {id: 'two', text: IN_TEXT, pictures: await all(1)})
    expect(world.last().content.msgtype).toBe('m.text')
    expect(shown()).toMatchObject([{caption: 'Cake 0', w: 390, h: 844}])
  })

  it('come with nothing else, not by another number, and only if what’s said of them can be so', async () => {
    await begin()
    const code = await world.handIn(CODE) as {id: number}
    const [good, other] = await all(2)
    await say(undefined, {id: 'no-code', pictures: [good]})
    expect(world.last().content).not.toHaveProperty([FIELD])
    await say(undefined, {id: 'midway', text: IN_TEXT, midway: true, pictures: [good]})
    expect(world.last().content).not.toHaveProperty([FIELD])
    const odd = [{id: code.id}, {id: 99}, {id: 'x'}, {hash: 'x'}, {size: 1_000_001}, {size: 0}, {w: 0}, {h: 'x'}].map(over => ({...good, ...over}))
    for (const [i, one] of odd.entries()) {
      await say(undefined, {id: `odd${i}`, text: IN_TEXT, pictures: [one]})
      expect(world.last().content, JSON.stringify(one)).not.toHaveProperty([FIELD])
    }
    await say(code, {id: 'last', pictures: [good, null, {...other, caption: 7}]})
    expect(shown()).toMatchObject([{caption: 'Cake 0'}, {}])
    expect(shown()![1]).not.toHaveProperty('caption')
    await say(undefined, {id: 'again', text: IN_TEXT, pictures: [good]})
    expect(world.last().content, 'other words have brought it').not.toHaveProperty([FIELD])
  })

  it('always fit into the message, however long the words and the captions are', async () => {
    await begin()
    const pictures = (await all(5)).map(each => ({...each, caption: '☃'.repeat(300)}))
    await say(undefined, {text: `${IN_TEXT}\n${'☃\n'.repeat(7000)}`, pictures})
    expect(shown()).toHaveLength(4)
    expect((shown()![0].caption as string).length).toBe(200)
    expect(Buffer.byteLength(JSON.stringify(world.last().content))).toBeLessThan(65_000)
  })

  it('are handed in only by a session at work, small, and not without end', async () => {
    const thread = await begin()
    expect([await world.handInPicture(PICTURE, {key: 'f'.repeat(64)}), await world.handInPicture(PICTURE, {size: 0}), await world.handInPicture(PICTURE, {size: 1_000_001})]).toEqual([401, 400, 400])
    await all(80)
    expect([await world.handInPicture(PICTURE), typeof await world.handIn(CODE)]).toEqual([429, 'object'])
    await world.write(OWNER, 'stop', inThread(thread))
    expect(await world.handInPicture(PICTURE)).toBe(401)
  })

  it('can be looked at by the next session in the thread, as pictures', async () => {
    const thread = await begin()
    const [one] = await all(1)
    await say(await world.handIn(CODE), {pictures: [one]})
    await world.session({state: 'leaving'})
    await world.write(OWNER, '@Claude with candles', inThread(thread))
    const [{said_since: said}] = world.briefs[1].earlier_requests_in_this_thread as {said_since: object[]}[]
    expect(said).toMatchObject([{who: 'session', pictures: [one.id], extensions: [expect.any(Number)]}])
    expect((await world.picture(one.id)).status).toBe(200)
  })
})

describe('an extension that somebody sends', () => {
  const file = (more: object = {}) => ({msgtype: 'm.file', filename: 'Cake.js', url: 'mxc://x/cake', info: {mimetype: 'text/javascript', size: Buffer.byteLength(CODE)}, [FIELD]: {hash, name: 'Cake'}, ...more})
  const WORDS = '@Claude Please change this extension of a conversation. Answer with an extension.\n\ncandles on it'
  const becauseOf = () => (world.rows('SELECT look_because FROM claude_runs ORDER BY asked_at, rowid').at(-1) as {look_because: string | null}).look_because

  it('goes to the session by its number, and counts as somebody else’s words', async () => {
    world.media['x/cake'] = new TextEncoder().encode(CODE)
    await world.write(OWNER, WORDS, file())
    expect(world.briefs[0]).toMatchObject({request: `(an extension, as a file: number 1)\n${WORDS}`, extensions: [1]})
    expect(world.briefs[0]).not.toHaveProperty('pictures')
    expect(world.last().body).not.toContain('can’t open')
    expect(becauseOf()).toContain('somebody else’s words')
    expect(await (await world.extension(1)).text()).toBe(CODE)
  })

  it('reaches a session at work too, with words that say so', async () => {
    const thread = await begin()
    await world.write(OWNER, 'take this one', {...file(), ...inThread(thread)})
    expect(await world.session()).toMatchObject({follow_ups: [{text: '(an extension, as a file: number 1)\ntake this one', extensions: [1]}]})
    expect(becauseOf()).toContain('somebody else’s words')
  })

  it('goes along when somebody answers the message that has it', async () => {
    await begin()
    await say(await world.handIn(CODE))
    await world.session({state: 'leaving'})
    await world.write(OWNER, '@Claude a smaller one', {'m.relates_to': {'m.in_reply_to': {event_id: world.sent.at(-1)!.id}}})
    expect(world.briefs[1].extensions).toHaveLength(1)
  })

  it('counts as somebody else’s words also when it comes in a message of Claude’s', async () => {
    const id = world.put(CLAUDE, {...file(), body: 'Here is a cake.'})
    await world.write(OWNER, '@Claude a smaller one', {'m.relates_to': {'m.in_reply_to': {event_id: id}}})
    expect([world.briefs[0].extensions, becauseOf()]).toEqual([[1], expect.stringContaining('somebody else’s words')])
  })

  it('counts as that also if somebody only links to it, in another thread of Claude’s', async () => {
    await begin()
    await say(await world.handIn(CODE))
    await world.write(OWNER, `@Claude something like https://matrix.to/#/!room:x/${world.sent.at(-1)!.id}`)
    expect([world.briefs[1].extensions, becauseOf()]).toEqual([[expect.any(Number)], expect.stringContaining('somebody else’s words')])
  })

  it('says whose each one is, by its number in the text that it came with', async () => {
    const thread = world.put(FRIEND, file({body: 'Mine is nicer', url: 'mxc://x/theirs'}))
    await world.write(OWNER, '@Claude candles on it', {...file(), ...inThread(thread)})
    const [brief] = world.briefs as {extensions: number[]; refers_to: string[]}[]
    const theirs = Number(/number (\d+)\)/.exec(brief.refers_to.join())![1])
    expect(brief.refers_to).toEqual([`(by somebody else) (an extension, as a file: number ${theirs})\nMine is nicer`])
    expect([brief.extensions.length, brief.extensions.includes(theirs)]).toEqual([2, true])
    const answered = world.put(FRIEND, {...file({body: 'Or this', url: 'mxc://x/other'}), ...inThread(thread)})
    await world.write(OWNER, 'and this?', {'m.relates_to': {...inThread(thread)['m.relates_to'], is_falling_back: false, 'm.in_reply_to': {event_id: answered}}})
    expect(await world.session()).toMatchObject({follow_ups: [{text: 'and this?', refers_to: [expect.stringMatching(/^\(by somebody else\) \(an extension, as a file: number \d+\)\nOr this$/)]}]})
  })

  const numberIn = (text: string) => Number(/^(?:\(by somebody else\) )?\(an extension, as a file: number (\d+)\)/.exec(text)?.[1])

  it('can be told from a friend’s in each later request, too, where only what the person wrote is still there', async () => {
    const thread = world.put(FRIEND, file({body: 'Mine is nicer', url: 'mxc://x/theirs'}))
    await world.write(OWNER, '@Claude candles on it', {...file(), ...inThread(thread)})
    const mine = numberIn(world.briefs[0].request as string)
    await world.session({state: 'leaving'})
    await world.write(OWNER, '@Claude and a cherry', inThread(thread))
    const [earlier] = world.briefs[1].earlier_requests_in_this_thread as {request: string; extensions: number[]}[]
    expect([earlier.extensions.length, numberIn(earlier.request)]).toEqual([2, mine])
  })

  it('has its number also where a long text loses its end', async () => {
    const thread = world.put(FRIEND, file({body: '<'.repeat(12_000), url: 'mxc://x/theirs'}))
    await world.write(OWNER, '@Claude candles on it', inThread(thread))
    const [text] = world.briefs[0].refers_to as string[]
    expect([text.length < 12_000, [numberIn(text)]]).toEqual([true, world.briefs[0].extensions])
  })

  it('has its number also in a message that apps may show in different ways', async () => {
    const other = world.put(FRIEND, file({body: 'Mine', url: 'mxc://x/theirs', format: 'org.matrix.custom.html', formatted_body: '<span data-mx-spoiler>Mine</span>'}))
    await world.write(OWNER, `@Claude something like https://matrix.to/#/!room:x/${other}`, file())
    const [text] = world.briefs[0].refers_to as string[]
    expect(text).toContain('apps may show in different ways')
    expect(numberIn(text)).toBeGreaterThan(0)
    expect(numberIn(text)).not.toBe(numberIn(world.briefs[0].request as string))
  })

  it('counts as somebody else’s words also if it was sent without a word right before another file, and then for the next request, too', async () => {
    const thread = (await (async () => {
      await world.write(OWNER, 'Cake.js', file({body: 'Cake.js'}))
      return world.write(OWNER, '@Claude build this in', {msgtype: 'm.file', filename: 'plan.pdf', url: 'mxc://x/plan', info: {mimetype: 'application/pdf'}})
    })()).id
    expect(becauseOf()).toContain('somebody else’s words')
    await world.session({state: 'leaving'})
    await world.write(OWNER, '@Claude now do it for everyone', inThread(thread))
    expect([world.briefs.length, becauseOf()]).toEqual([2, expect.stringContaining('somebody else’s words')])
  })

  it('goes along with what the same person writes right after it, who hears of that', async () => {
    await world.write(OWNER, 'Cake.js', file({body: 'Cake.js'}))
    await world.write(OWNER, '@Claude candles on it', {msgtype: 'm.image', filename: 'cake.png', url: 'mxc://x/picture', info: {mimetype: 'image/png'}})
    expect(world.briefs[0]).toMatchObject({pictures: [expect.any(Number)], extensions: [expect.any(Number)]})
    expect(world.bodies().join()).toContain('One picture and one extension go along')
  })

  it('counts as that for each later request in the thread, where a session left one', async () => {
    const thread = await begin()
    await say(await world.handIn(CODE))
    await world.session({state: 'leaving'})
    await world.write(OWNER, '@Claude now for everyone', inThread(thread))
    expect(world.rows('SELECT look_because FROM claude_runs ORDER BY asked_at, rowid')).toEqual([{look_because: null}, {look_because: expect.stringContaining('somebody else’s words')}])
  })

  it.each([['no hash', {[FIELD]: {name: 'Cake'}}], ['another address', {url: 'https://elsewhere.example/x'}], ['more than achat takes', {info: {size: 50_000_001}}], ['nothing of ours', {[FIELD]: undefined}]])('is any other file with %s', async (_, more) => {
    await world.write(OWNER, '@Claude look at this', file(more))
    expect(world.briefs[0]).not.toHaveProperty('extensions')
    expect(world.last().body).toContain('I can’t open the file')
  })
})
