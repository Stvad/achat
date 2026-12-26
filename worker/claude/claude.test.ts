// @vitest-environment node
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {ADMIN, CLAUDE, createWorld, FRIEND, OWNER, PNG, SESSION, STRANGER, type World} from './world.testing'

const HOUR = 60 * 60 * 1000
let world: World
const enter = (options?: Parameters<typeof createWorld>[0]) => {
  world = createWorld(options)
  vi.stubGlobal('fetch', world.fakeFetch)
}
beforeEach(() => {
  vi.useFakeTimers({toFake: ['Date'], now: Date.parse('2026-12-25')})
  vi.spyOn(console, 'error').mockImplementation(() => {})
  enter()
})
afterEach(() => vi.useRealTimers())
const pass = (hours: number) => vi.setSystemTime(Date.now() + hours * HOUR)

describe('asking', () => {
  it('starts a session with the request, and answers in a thread with the link', async () => {
    const {id, status} = await world.write(OWNER, '@Claude show the weekday')
    expect(status).toBe(200)
    expect(world.briefs).toEqual([{request_id: world.runId(), request: '@Claude show the weekday', refers_to: [], earlier_requests_in_this_thread: []}])
    expect(world.sent).toHaveLength(1)
    expect(world.last().body).toContain(SESSION)
    expect(world.last().content).toMatchObject({'m.relates_to': {rel_type: 'm.thread', event_id: id}, 'm.mentions': {user_ids: [OWNER]}})
  })

  it('starts one session when the homeserver pushes a message again', async () => {
    enter({dailyLimit: 1}) // so that the second push finds the limit reached as well
    const id = world.put(OWNER, {msgtype: 'm.text', body: '@Claude show the weekday'})
    await Promise.all([world.push(id), world.push(id)])
    pass(25)
    await world.push(id)
    expect(world.briefs).toHaveLength(1)
    expect(world.sent).toHaveLength(1)
  })

  it('leaves the answer to the push that is still starting the session', async () => {
    let start: (response: Response) => void = () => {}
    world.starts = [new Promise(resolve => (start = resolve))]
    const id = world.put(OWNER, {msgtype: 'm.text', body: '@Claude show the weekday'})
    const first = world.push(id)
    await vi.waitFor(() => expect(world.starts).toEqual([]))
    await world.push(id)
    expect(world.sent).toEqual([])
    start(Response.json({claude_code_session_url: SESSION}))
    await first
    expect(world.bodies()).toEqual([expect.stringContaining(SESSION)])
  })

  it('owns up when it was cut off while starting', async () => {
    world.starts = [new Promise(() => {})]
    void world.push(world.put(OWNER, {msgtype: 'm.text', body: '@Claude show the weekday'}))
    await vi.waitFor(() => expect(world.starts).toEqual([]))
    pass(1)
    await world.checkUp()
    expect(world.last().body).toContain('don’t know')
  })

  it('passes on what the request refers to, and what was asked in the thread before', async () => {
    world.events.set('$idea', {sender: FRIEND, type: 'm.room.message', content: {msgtype: 'm.text', body: 'Weekdays would be nice'}})
    const first = await world.write(OWNER, '> <@friend:x> Weekdays would be nice\n\n@Claude do that', {'m.relates_to': {'m.in_reply_to': {event_id: '$idea'}}})
    await world.write(OWNER, '@Claude in bold', {'m.relates_to': {rel_type: 'm.thread', event_id: first.id, is_falling_back: true, 'm.in_reply_to': {event_id: '$claude-0'}}})
    expect(world.briefs[0]).toMatchObject({request: '@Claude do that', refers_to: ['Weekdays would be nice']})
    expect(world.briefs[1]).toMatchObject({
      request: '@Claude in bold', refers_to: ['@Claude do that'],
      earlier_requests_in_this_thread: [{request: '@Claude do that', state: 'working', pull_request: null}],
    })
  })

  it('says that pictures aren’t passed on', async () => {
    await world.write(OWNER, '@Claude move this button', {msgtype: 'm.image'})
    expect(world.last().body).toContain('pictures')
  })

  it.each([
    ['nobody addressed', OWNER, 'hello', {}],
    ['another name', OWNER, '@claudette and me@claude.ai', {}],
    ['a thank-you, where the client mentions whoever is answered', OWNER, 'thanks!', {'m.mentions': {user_ids: [CLAUDE]}, 'm.relates_to': {'m.in_reply_to': {event_id: '$x'}}}],
    ['an edit', OWNER, '* @Claude show it', {'m.relates_to': {rel_type: 'm.replace', event_id: '$x'}}],
    ['an answer that quotes a mention', OWNER, 'good idea', {'m.relates_to': {'m.in_reply_to': {event_id: '$x'}},
      formatted_body: '<mx-reply><blockquote><a href="https://matrix.to/#/@claude:x">Claude</a> hi</blockquote></mx-reply>good idea'}],
    ['a program', OWNER, '@Claude show it', {msgtype: 'm.notice'}],
    ['Claude itself', CLAUDE, '@Claude show it', {}],
  ])('ignores %s', async (_, sender, body, more) => {
    expect((await world.write(sender, body, more)).status).toBe(200)
    expect([world.briefs, world.sent]).toEqual([[], []])
  })

  it('understands a mention picked from a list, which is written as a name', async () => {
    await world.write(OWNER, 'Claude: show the weekday', {formatted_body: '<a href="https://matrix.to/#/%40claude%3Ax">Claude</a>: show the weekday'})
    expect(world.briefs).toHaveLength(1)
  })

  it.each([[FRIEND, 'owner'], [ADMIN, 'owner'], [STRANGER, 'my list']])('politely refuses %s and starts nothing', async (sender, why) => {
    const {id} = await world.write(sender, '@Claude show the weekday')
    await world.push(id)
    expect(world.briefs).toEqual([])
    expect(world.sent).toHaveLength(1)
    expect(world.last().body).toContain(why)
  })

  it('believes the homeserver, not the push, about the message and its room', async () => {
    expect(await world.push('$invented')).toBe(200)
    const {id} = await world.write(OWNER, 'hello')
    world.events.set(id, {sender: OWNER, type: 'm.room.message', content: {msgtype: 'm.text', body: '@Claude hi'}})
    expect(await world.push(id, '!elsewhere:x')).toBe(200)
    expect(world.briefs).toEqual([])
  })

  it('stops at the daily limit, which failed starts don’t count towards', async () => {
    enter({dailyLimit: 1})
    world.starts = [new Response('{}', {status: 429})]
    await world.write(OWNER, '@Claude one')
    expect(world.last().body).toContain('couldn’t start')
    await world.write(OWNER, '@Claude two')
    await world.write(OWNER, '@Claude three')
    expect(world.briefs.map(({request}) => request)).toEqual(['@Claude two'])
    expect(world.last().body).toContain('all for today')
    pass(25)
    await world.write(OWNER, '@Claude four')
    expect(world.briefs).toHaveLength(2)
  })

  it.each(['no answer', new Response('{}', {status: 500})] as const)('doesn’t start a second session when the first may be running (%#)', async start => {
    world.starts = [start]
    const {id} = await world.write(OWNER, '@Claude show the weekday')
    expect(world.last().body).toContain('don’t know')
    await world.push(id)
    expect([world.briefs, world.sent.length]).toEqual([[], 1])
  })

  it('asks for another push when it couldn’t answer, and then only answers', async () => {
    world.refusesMessages = 1
    const {id, status} = await world.write(OWNER, '@Claude show the weekday')
    expect([status, world.sent.length]).toEqual([502, 0])
    expect(await world.push(id)).toBe(200)
    expect([world.briefs.length, world.sent.length]).toEqual([1, 1])
  })

  it('gives its answer in the hourly check when no push comes again', async () => {
    world.refusesMessages = 1
    await world.write(OWNER, '@Claude show the weekday')
    await world.checkUp()
    expect(world.bodies()).toEqual([expect.stringContaining(SESSION)])
  })

  it('is off without its secrets, and has the homeserver try later', async () => {
    expect(await world.push('$any', undefined, {CLAUDE_TASK_TOKEN: undefined})).toBe(503)
  })
})

describe('reporting', () => {
  beforeEach(() => world.write(OWNER, '@Claude show the weekday'))

  it('says when the pull request is there, and what it is once the checks are done', async () => {
    expect(await world.openPull()).toBe(202)
    expect(world.last().body).toContain('The checks are running')
    await world.finishChecks('success')
    expect(world.sent).toHaveLength(3)
    for (const words of ['Dates show the weekday.', 'Not tested: A real iPhone.', '1 file, +3 −1', 'checks passed', '✅'])
      expect(world.last().body).toContain(words)
    expect(world.last().body).not.toContain('Look closely')
    expect(world.last().content['m.mentions']).toEqual({user_ids: [OWNER, ADMIN]})
  })

  it('says everything once, however often GitHub calls', async () => {
    await world.openPull()
    await Promise.all([world.openPull(), world.openPull()])
    await Promise.all([world.finishChecks('success'), world.finishChecks('success')])
    pass(25)
    await world.finishChecks('success')
    await world.checkUp()
    expect(world.sent).toHaveLength(3)
  })

  it('announces a pull request once, however long its checks take', async () => {
    await world.openPull()
    pass(25)
    await world.checkUp()
    expect(world.sent).toHaveLength(2)
  })

  it('finds the pull request by itself when GitHub’s calls never came', async () => {
    await world.openPull({number: 13})
    expect(world.sent).toHaveLength(1)
    world.checks = 'success'
    await world.checkUp()
    expect(world.last().body).toContain('checks passed')
  })

  it('names the parts that need a close look', async () => {
    world.files = [{filename: 'src/x.ts', previous_filename: 'src/engine/x.ts', additions: 0, deletions: 0}, {filename: 'pnpm-lock.yaml', additions: 1, deletions: 0}]
    await world.openPull()
    await world.finishChecks('success')
    expect(world.last().body).toContain('Look closely: it changes the engine, which holds keys and messages; which code by others achat runs.')
  })

  it.each([['failed', 'failure', {}], ['doesn’t fit', 'running', {mergeable: false}]] as const)('says why it can’t go in: %s', async (why, checks, over) => {
    world.checks = checks
    await world.openPull(over)
    expect(world.last().body).toContain(why)
    expect(world.last().body).not.toContain('✅')
  })

  it('waits while it’s a draft', async () => {
    world.checks = 'success'
    await world.openPull({draft: true})
    expect(world.last().body).not.toContain('✅')
  })

  it('shows the screenshots before the result, but only real pictures', async () => {
    world.screenshots = {'after.png': PNG, 'page.png': new TextEncoder().encode('<script>alert(1)</script>....')}
    await world.openPull()
    await world.finishChecks('success')
    const [picture, result] = world.sent.slice(2)
    expect(world.sent).toHaveLength(4)
    expect(picture.content).toMatchObject({msgtype: 'm.image', body: 'after.png', url: 'mxc://x/picture', info: {w: 256, h: 512}})
    expect(result.body).toContain('✅')
  })

  it.each([
    ['another branch', {base: {ref: 'main'}}],
    ['a fork', {head: {ref: 'PLACE', sha: 'aaa', repo: {full_name: 'x/achat'}}}],
  ])('ignores a pull request that only looks like ours: %s', async (_, over) => {
    if ('head' in over) over.head!.ref = `claude/ask-${world.runId()}`
    await world.openPull(over)
    expect(world.sent).toHaveLength(1)
  })

  it('takes calls only from GitHub', async () => {
    world.checks = 'success'
    await world.openPull()
    const before = world.sent.length
    expect(await world.webhook('pull_request', {pull_request: {number: 12}}, `sha256=${'0'.repeat(64)}`)).toBe(401)
    expect(await world.webhook('pull_request', {pull_request: {number: 12}}, '')).toBe(401)
    expect(world.sent).toHaveLength(before)
  })

  it('says once when nothing comes of a session', async () => {
    pass(2)
    await world.checkUp()
    expect(world.sent).toHaveLength(1)
    pass(2)
    await world.checkUp()
    pass(25)
    await world.checkUp()
    expect(world.sent).toHaveLength(2)
    expect(world.last().body).toContain('No pull request')
  })
})

describe('approving', () => {
  let result: string
  beforeEach(async () => {
    await world.write(OWNER, '@Claude show the weekday')
    await world.openPull()
    await world.finishChecks('success')
    result = world.last().id
  })

  it.each([OWNER, ADMIN])('merges on a ✅ from %s, exactly what the message described', async person => {
    const {id} = await world.react(person, result, '✅\uFE0F')
    await world.push(id)
    expect(world.merges).toEqual([{sha: 'aaa', number: '12'}])
    expect(world.last().body).toContain('Merged. It isn’t live yet')
    expect(world.sent).toHaveLength(4)
  })

  it.each([FRIEND, STRANGER])('doesn’t merge for %s', async person => {
    await world.react(person, result)
    expect(world.merges).toEqual([])
    expect(world.last().body).toContain('Only an admin’s')
  })

  it('takes only a ✅, and only on a result', async () => {
    await world.react(OWNER, result, '👍')
    await world.react(OWNER, world.sent[0].id)
    await world.react(OWNER, world.sent[1].id)
    expect(world.merges).toEqual([])
    expect(world.sent).toHaveLength(3)
  })

  it('doesn’t merge what was pushed after the message, and asks again with a new result', async () => {
    world.pull!.head.sha = 'bbb'
    await world.react(OWNER, result)
    expect(world.merges).toEqual([])
    expect(world.last().body).toContain('changed since')
    await world.finishChecks('success')
    await world.react(OWNER, world.last().id)
    expect(world.merges).toEqual([{sha: 'bbb', number: '12'}])
  })

  it('doesn’t merge when the checks no longer pass', async () => {
    world.checks = 'failure'
    await world.react(OWNER, result)
    expect(world.merges).toEqual([])
    expect(world.last().body).toContain('checks haven’t passed')
  })

  it.each([
    ['another pull request’s', [{number: 13, base: {ref: 'rust-engine'}}]],
    ['one that also ran for another base', [{number: 12, base: {ref: 'rust-engine'}}, {number: 13, base: {ref: 'claude/doctored'}}]],
  ])('doesn’t take %s checks for its own', async (_, pulls) => {
    world.checks = 'failure'
    world.otherRuns = [{status: 'completed', conclusion: 'success', pull_requests: pulls}]
    await world.react(OWNER, result)
    expect(world.merges).toEqual([])
  })

  it('doesn’t merge into another branch than the one it was made for', async () => {
    world.pull!.base.ref = 'main'
    await world.react(OWNER, result)
    expect(world.merges).toEqual([])
  })

  it.each([
    ...['.github/workflows/check.yml', 'scripts/check.mjs', 'package.json', 'vite.config.ts', 'eslint-rules/x.js', '.npmrc']
      .map((filename): [string, World['files']] => [filename, [{filename, additions: 1, deletions: 1}]]),
    ['more files than GitHub lists', Array.from({length: 300}, (_, i) => ({filename: `src/${i}.ts`, additions: 1, deletions: 0}))],
  ])('leaves a change to %s to GitHub', async (_, files) => {
    world.files = files
    await world.react(OWNER, result)
    expect(world.merges).toEqual([])
    expect(world.last().body).toContain('on GitHub')
  })

  it.each([[409, 'changed since'], [405, 'refused']])('says so when GitHub answers %i', async (status, words) => {
    world.mergeStatus = status
    await world.react(OWNER, result)
    expect(world.last().body).toContain(words)
  })

  it('tries again after an error, and notices when the first try had worked', async () => {
    world.mergeStatus = 502
    const {id, status} = await world.react(OWNER, result)
    expect(status).toBe(502)
    Object.assign(world.pull!, {state: 'closed', merged_at: 'now'})
    expect(await world.push(id)).toBe(200)
    expect(world.last().body).toContain('Merged')
  })

  it('says when it was closed or merged on GitHub', async () => {
    Object.assign(world.pull!, {state: 'closed'})
    await world.webhook('pull_request', {pull_request: {number: 12}})
    pass(25)
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(world.sent).toHaveLength(4)
    expect(world.last().body).toContain('closed without merging')
    Object.assign(world.pull!, {merged_at: 'now'})
    await world.webhook('pull_request', {pull_request: {number: 12}})
    expect(world.last().body).toContain('Merged')
  })
})
