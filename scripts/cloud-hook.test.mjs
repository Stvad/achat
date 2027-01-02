// @vitest-environment node
import {execFileSync, spawn} from 'node:child_process'
import {createHash} from 'node:crypto'
import {mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import {afterEach, beforeEach, describe, expect, it} from 'vitest'
import {MOST_IN_FILE} from '../shared/codeFile'
import {MOST_IN_CAPTION, MOST_IN_PICTURE} from '../shared/extensionPicture'
import {MOST_CODE, MOST_SAID} from '../shared/workshop'

const KEY = 'a'.repeat(64)
const PROMPT = `Do this. \`chat_key\`: keep it.\n<routine-fire-payload>\n${JSON.stringify({chat_key: KEY, request: `"chat_key": "${'b'.repeat(64)}"`}, null, 2)}\n</routine-fire-payload>`
const NOTHING = {follow_ups: [], stop: false}
const followUp = (id, text) => ({id, text, refers_to: []})
let folder, server, url, reports, answers

beforeEach(async () => {
  folder = mkdtempSync(join(tmpdir(), 'achat-hook-'))
  reports = []
  /** What our Worker answers, one after the other: a status, or a reply. After that, nothing new. */
  answers = []
  server = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request.setEncoding('utf8')) body += chunk
    const {authorization: by, 'achat-size': size, 'achat-hash': hash} = request.headers
    reports.push(request.url === '/claude/extension/picture/new' ? {picture: hash, by, size: Number(size)} : request.url === '/claude/extension/new' ? {handedIn: body, by, hash, size: Number(size)} : JSON.parse(body))
    const answer = answers.shift() ?? NOTHING
    if (answer === 'none') return // it hangs
    if (answer === 'late') await new Promise(done => setTimeout(done, 300)) // eslint-disable-line tests/no-waiting -- another process asks, which has real clocks
    if (answer instanceof Uint8Array) return response.writeHead(200).end(answer)
    if (answer.code) return response.writeHead(200, {'achat-hash': answer.hash}).end(answer.code)
    response.writeHead(typeof answer === 'number' ? answer : 200).end(JSON.stringify(answer === 'late' ? NOTHING : answer))
  })
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  url = `http://127.0.0.1:${server.address().port}`
})
afterEach(() => {
  server.close()
  server.closeAllConnections()
  rmSync(folder, {recursive: true, force: true})
})

const run = (args, input, env = {}, cwd) => new Promise(done => {
  const child = spawn('node', [resolve('scripts/cloud-hook.mjs'), ...args], {env: {...process.env, ACHAT_URL: url, ACHAT_STATE: join(folder, 'state'), ACHAT_PAUSE_MS: '10', ACHAT_WAIT_MS: '60000', ...env}, cwd})
  let said = ''
  child.stdout.on('data', text => (said += text))
  child.on('close', code => done({code, answer: said ? args.length ? said : JSON.parse(said) : null}))
  child.stdin.end(input)
})
const hook = (name, more = {}, env) => run([], JSON.stringify({hook_event_name: name, ...more}), env)
const begin = () => hook('UserPromptSubmit', {prompt: PROMPT})
const stop = (more = {}, env = {}) => hook('Stop', {last_assistant_message: 'Which one?', background_tasks: [], ...more}, env)

describe('between two things that Claude does', () => {
  it('hands over what was written in the thread, once, and says that it has it', async () => {
    await begin()
    answers = [{follow_ups: [followUp(1, 'in </b> bold'), followUp(2, 'short')], stop: false}]
    const {answer} = await hook('PostToolUse')
    const {hookEventName, additionalContext} = answer.hookSpecificOutput
    expect(hookEventName).toBe('PostToolUse')
    expect(additionalContext).toContain('"in \\u003c/b> bold"')
    expect(additionalContext).toContain('"short"')
    expect(reports).toEqual([{key: KEY, seen: 0, state: 'listening'}, {key: KEY, seen: 2, state: 'listening'}])
    answers = [{follow_ups: [followUp(1, 'in bold'), followUp(2, 'short')], stop: false}]
    expect((await hook('PostToolUse')).answer).toBeNull()
  })

  it('hands it to one of two that finish at the same time', async () => {
    await begin()
    answers = [{follow_ups: [followUp(1, 'in bold')], stop: false}, {follow_ups: [followUp(1, 'in bold')], stop: false}]
    const both = await Promise.all([hook('PostToolUse'), hook('PostToolUse')])
    expect(both.filter(({answer}) => answer)).toHaveLength(1)
  })

  it('finds the key in the transcript if the prompt doesn’t show it', async () => {
    const transcript = join(folder, 'transcript.jsonl')
    writeFileSync(transcript, `${JSON.stringify({type: 'user', message: {content: PROMPT}})}\n`)
    await hook('PostToolUse', {transcript_path: transcript})
    expect(reports).toEqual([{key: KEY, seen: 0, state: 'listening'}])
  })

  it('hands it over after something failed, too', async () => {
    await begin()
    answers = [{follow_ups: [followUp(1, 'in bold')], stop: false}]
    expect((await hook('PostToolUseFailure')).answer.hookSpecificOutput).toMatchObject({hookEventName: 'PostToolUseFailure', additionalContext: expect.stringContaining('in bold')})
  })

  it('puts what’s too long for a hook’s answer into a file, whole', async () => {
    await begin()
    const text = `${'long '.repeat(3000)}end`
    answers = [{follow_ups: [followUp(1, text)], stop: false}]
    const {additionalContext} = (await hook('PostToolUse')).answer.hookSpecificOutput
    expect(additionalContext.length).toBeLessThan(1000)
    const [path] = /\/\S+\.json/.exec(additionalContext)
    expect(JSON.parse(readFileSync(path, 'utf8'))).toEqual([{text}])
  })

  it('doesn’t hold up the work when our Worker hangs, and then leaves it alone for a while', async () => {
    const nothing = {code: 0, answer: null}
    // On a busy computer its time can be over before our Worker has heard anything. Then it needs more.
    for (let seconds = 1; !reports.length; seconds *= 2) {
      rmSync(join(folder, 'state'), {recursive: true, force: true})
      await begin()
      answers = ['none']
      expect(await hook('PostToolUse', {}, {ACHAT_HURRY_S: String(seconds)})).toEqual(nothing)
    }
    const heard = reports.length
    for (let i = 0; i < 2; i++) expect(await hook('PostToolUse')).toEqual(nothing)
    expect(reports).toHaveLength(heard)
  })

  it('stops when told to', async () => {
    await begin()
    answers = [{follow_ups: [], stop: true}]
    expect((await hook('PostToolUse')).answer).toMatchObject({continue: false})
  })

  it('doesn’t ask after each of many quick steps', async () => {
    await begin()
    for (let i = 0; i < 3; i++) await hook('PostToolUse', {}, {ACHAT_PAUSE_MS: '60000'})
    expect(reports).toHaveLength(1)
  })

  it('takes nothing for a part of the session that can’t act on it', async () => {
    await begin()
    answers = [{follow_ups: [followUp(1, 'in bold')], stop: false}]
    expect((await hook('PostToolUse', {agent_id: 'x'})).answer).toBeNull()
    expect(reports).toEqual([{key: KEY, seen: 0, state: 'busy'}])
  })

  it.each([['isn’t about a request', () => hook('UserPromptSubmit', {prompt: 'hi'})], ['has a key that’s no longer good', async () => { await begin(); answers = [401, 401, 401] }]])('leaves a session alone that %s', async (_, prepare) => {
    await prepare()
    expect(await hook('PostToolUse')).toEqual({code: 0, answer: null})
    expect(await run(['step', 'Reading'], '')).toEqual({code: 0, answer: null})
    expect(await run([], 'no JSON')).toEqual({code: 0, answer: null})
  })
})

it('passes on what Claude says it’s doing', async () => {
  await begin()
  expect(await run(['step', 'Reading how', 'dates are shown'], '')).toEqual({code: 0, answer: null})
  expect(reports).toEqual([{key: KEY, seen: 0, state: 'busy', doing: 'Reading how dates are shown'}])
})

describe('an answer to somebody while Claude goes on', () => {
  const WORDS = 'Both, `$(date)` says "so".\n\nIt’s in the menu.'
  const said = {id: expect.stringMatching(/^[\w-]+$/), text: WORDS, midway: true}

  it('is posted at once, as it is', async () => {
    await begin()
    const {code, answer} = await run(['answer'], `${WORDS}\n`)
    expect([code, answer]).toEqual([0, expect.stringContaining('in the thread')])
    expect(reports).toEqual([{key: KEY, seen: 0, state: 'busy', said}])
  })

  it('is posted with a later step if nobody took it, as the same one', async () => {
    await begin()
    answers = [502]
    expect(await run(['answer'], WORDS)).toEqual({code: 0, answer: expect.stringContaining('next steps')})
    rmSync(join(folder, 'state/away')) // a minute later
    await hook('PostToolUse')
    await hook('PostToolUse')
    expect(reports).toEqual([{key: KEY, seen: 0, state: 'busy', said}, {key: KEY, seen: 0, state: 'listening', said: reports[0].said}, {key: KEY, seen: 0, state: 'listening'}])
  })

  it('is asked for where a message is handed over, but not if that’s from achat', async () => {
    await begin()
    const newsOf = async more => {
      answers = [{follow_ups: [{...followUp(reports.length + 1, 'on the iPad too?'), ...more}], stop: false}]
      return (await hook('PostToolUse')).answer.hookSpecificOutput.additionalContext
    }
    expect(await newsOf()).toContain(`node ${resolve('scripts/cloud-hook.mjs')} answer`)
    expect(await newsOf({from: 'achat'})).not.toContain('cloud-hook.mjs')
  })

  it('is one of several at the same moment, and none gets lost', async () => {
    await begin()
    answers = Array(4).fill(502)
    await Promise.all(['a', 'b', 'c', 'd'].map(words => run(['answer'], words)))
    // Those that came after the first refusal didn't try, so some of these are left.
    rmSync(join(folder, 'state/away'))
    answers = []
    reports = []
    for (let i = 0; i < 4; i++) await hook('PostToolUse', {}, {ACHAT_PAUSE_MS: '0'})
    expect(reports.map(({said}) => said.text).sort()).toEqual(['a', 'b', 'c', 'd'])
  })

  it('is no longer owed after that', async () => {
    await begin()
    answers = [{follow_ups: [followUp(1, 'on the iPad too?')], stop: false}]
    await hook('PostToolUse')
    await run(['answer'], WORDS)
    reports = []
    await stop({background_tasks: [{id: 'x', type: 'subagent'}]})
    expect(reports).toEqual([{key: KEY, seen: 1, state: 'listening'}])
  })

  it('needs words, and says how to give them', async () => {
    await begin()
    const {code, answer} = await run(['answer', 'It', 'does.'], ' \n')
    expect([code, answer, reports]).toEqual([1, expect.stringContaining('<<'), []])
  })
})

describe('showing pictures', () => {
  const png = (path, what = 0, size = 100) => {
    writeFileSync(join(folder, path), Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 13, 10, 26, 10, what]), Buffer.alloc(size)]))
    return join(folder, path)
  }
  const git = (...args) => execFileSync('git', args, {cwd: join(folder, 'session'), encoding: 'utf8', env: GIT_ENV}).trim()
  const GIT_ENV = {...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_SYSTEM: '/dev/null', ...Object.fromEntries(['AUTHOR', 'COMMITTER'].flatMap(who => [[`GIT_${who}_NAME`, 'a'], [`GIT_${who}_EMAIL`, 'a@x']]))}
  const BRANCH = 'claude/ask-0123456789ab'
  const show = (...paths) => run(['show', ...paths], '', GIT_ENV, join(folder, 'session'))
  const onBranch = (...args) => execFileSync('git', [`--git-dir=${join(folder, 'github')}`, ...args, `refs/heads/${BRANCH}-screenshots`], {encoding: 'utf8'}).trim().split('\n')
  beforeEach(async () => {
    execFileSync('git', ['init', '-q', '--bare', join(folder, 'github')])
    mkdirSync(join(folder, 'session'))
    git('init', '-q')
    git('checkout', '-q', '-b', BRANCH)
    git('remote', 'add', 'origin', join(folder, 'github'))
    writeFileSync(join(folder, 'session/private.txt'), 'x')
    git('add', '.')
    git('commit', '-qm', 'a')
    writeFileSync(join(folder, 'session/staged.txt'), 'x')
    git('add', '.')
    await begin()
  })

  it('puts them, and nothing else, on a branch of their own, and has them posted', async () => {
    answers = [{...NOTHING, shown: 2}]
    const status = git('status', '--short', '--branch')
    expect(await show(png('1-before.png'), png('2-after.png', 1))).toEqual({code: 0, answer: 'Posted in the thread: 2 pictures.\n'})
    expect(reports).toEqual([{key: KEY, seen: 0, state: 'busy', show: true}])
    expect(onBranch('ls-tree', '--name-only')).toEqual(['1-before.png', '2-after.png'])
    expect(git('status', '--short', '--branch')).toBe(status)
    // And later others, in place of those.
    answers = [{...NOTHING, shown: 1}]
    expect((await show(png('2-after.png', 2))).answer).toContain('the one that has changed')
    expect(onBranch('ls-tree', '--name-only')).toEqual(['2-after.png'])
    expect(onBranch('rev-list')).toHaveLength(2)
  })

  it('asks again if they aren’t there yet or nobody answers, and says so if nothing comes of it', async () => {
    answers = [{...NOTHING, shown: 0}, 502, {...NOTHING, shown: 1}]
    expect((await show(png('1.png'))).answer).toContain('Posted')
    reports = []
    expect(await show(png('1.png'))).toEqual({code: 0, answer: expect.stringContaining('Nothing was posted now')})
    expect(reports).toHaveLength(3)
  })

  it.each([
    ['none', () => []], ['five', () => [1, 2, 3, 4, 5].map(n => png(`${n}.png`))], ['what isn’t there', () => ['gone.png']], ['what isn’t one', () => { writeFileSync(join(folder, 'a.png'), '<svg>'); return [join(folder, 'a.png')] }],
    ['any from the hook’s own folder', () => [png('state/other.png')]], ['one that came from the chat', () => [png('state/picture-1.png', 5)]], ['a link to that', () => { png('state/picture-1.png', 5); symlinkSync(join(folder, 'state/picture-1.png'), join(folder, 'a.png')); return [join(folder, 'a.png')] }],
    ['a copy of that, among others', () => { png('state/picture-1.png', 5); return [png('1-before.png'), png('2-after.png', 5)] }],
    ['two of the same name', () => { mkdirSync(join(folder, 'b')); return [png('a.png'), png('b/a.png')] }], ['one in the repository', () => [png('session/a.png')]],
    ['a large one', () => [png('a.png', 0, 3_000_000)]], ['one with an odd name', () => [png('a b.png')]],
    ['one from another branch', () => { git('checkout', '-q', '-b', 'main'); return [png('a.png')] }],
  ])('refuses %s, and publishes nothing', async (_, given) => {
    expect(await show(...given())).toEqual({code: 1, answer: expect.stringContaining('Not shown')})
    expect([reports, execFileSync('git', [`--git-dir=${join(folder, 'github')}`, 'for-each-ref'], {encoding: 'utf8'})]).toEqual([[], ''])
  })
})

describe('waiting', () => {
  const LONG = '60'
  /** Prints something the third time. */
  const third = () => `echo x >> ${join(folder, 'tries')}; [ "$(wc -l < ${join(folder, 'tries')})" -ge 3 ] && echo success; true`

  it('ends as soon as the command prints something, and passes that on', async () => {
    await begin()
    expect(await run(['wait', LONG, third()], '')).toEqual({code: 0, answer: 'success\n'})
    expect(reports).toEqual([{key: KEY, seen: 0, state: 'listening'}, {key: KEY, seen: 0, state: 'listening'}])
  })

  it('ends as soon as somebody has written something, which the hook then hands over', async () => {
    await begin()
    await hook('PostToolUse', {}, {ACHAT_PAUSE_MS: '60000'}) // a moment ago, so that it wouldn't ask again yet
    answers = [502, NOTHING, {follow_ups: [followUp(1, 'on the iPad too?')], stop: false}, {follow_ups: [followUp(1, 'on the iPad too?')], stop: false}]
    writeFileSync(join(folder, 'state/away'), '')
    const {code, answer} = await run(['wait', LONG, 'false'], '')
    expect([code, answer]).toEqual([0, expect.stringContaining('written in the thread')])
    // Its words come only from the hook, so that nothing else can pass for them.
    expect(answer).not.toContain('iPad')
    expect((await hook('PostToolUse', {}, {ACHAT_PAUSE_MS: '60000'})).answer.hookSpecificOutput.additionalContext).toContain('on the iPad too?')
  })

  describe('for reviewers', () => {
    const launch = id => hook('PostToolUse', {tool_name: 'Agent', tool_response: {status: 'async_launched', agentId: id}})
    const handIn = id => hook('PostToolUse', {tool_name: 'SubagentHandback', agent_id: id})
    const DONE = {code: 0, answer: expect.stringContaining('All reviewers are done')}

    it.each([['hands in what it found', handIn], ['just ends', id => hook('SubagentStop', {agent_id: id})]])('ends when the last one %s', async (_, end) => {
      await begin()
      for (const id of ['a1', 'a2']) await launch(id)
      await end('a1')
      const waiting = run(['wait', LONG], '')
      await hook('PostToolUse', {tool_name: 'Bash', agent_id: 'a2'})
      await end('a2')
      expect(await waiting).toEqual(DONE)
    })

    it('ends at once if they were done before it began, but not once Claude has heard from them', async () => {
      await begin()
      await launch('a1')
      await handIn('a1')
      expect(await run(['wait', LONG], '')).toEqual(DONE)
      await hook('PostToolUse', {tool_name: 'Bash'}) // now it hears
      expect((await run(['wait', LONG, third()], '')).answer).toBe('success\n')
      // A new one counts, and the old one no more.
      await launch('a2')
      expect((await run(['wait', '1'], '')).answer).toContain('Nothing yet')
      await handIn('a2')
      expect(await run(['wait', LONG], '')).toEqual(DONE)
    })

    it('doesn’t wait for one that Claude stopped, and hears of each end once', async () => {
      await begin()
      for (const id of ['a1', 'a2']) await launch(id)
      await hook('PostToolUse', {tool_name: 'TaskStop', tool_input: {task_id: 'a1'}})
      await handIn('a2')
      expect(await run(['wait', LONG], '')).toEqual(DONE)
      await hook('PostToolUse', {tool_name: 'Bash'})
      await hook('SubagentStop', {agent_id: 'a2'}) // a little later than the hand-in
      expect((await run(['wait', LONG, third()], '')).answer).toBe('success\n')
    })

    it('looks only at those that work in the background', async () => {
      await begin()
      await hook('PostToolUse', {tool_name: 'Agent', tool_response: {status: 'completed', agentId: 'a1'}})
      await handIn('b1') // a part of a part
      expect((await run(['wait', LONG, third()], '')).answer).toBe('success\n')
      await launch('a2')
      await handIn('a2')
      expect(await run(['wait', LONG], '')).toEqual(DONE)
    })
  })

  it('ends when it’s told to stop, which the hook then does', async () => {
    await begin()
    answers = [{follow_ups: [], stop: true}, {follow_ups: [], stop: true}]
    expect((await run(['wait', LONG], '')).answer).toContain('written in the thread')
    expect((await hook('PostToolUse')).answer).toMatchObject({continue: false})
  })

  it('goes on after what Claude has already', async () => {
    await begin()
    writeFileSync(join(folder, 'state/told-1'), '')
    answers = [{follow_ups: [followUp(1, 'on the iPad too?')], stop: false}]
    expect((await run(['wait', LONG, third()], '')).answer).toBe('success\n')
  })

  it('ends when its time is over, also if everything hangs', async () => {
    await begin()
    answers = ['none']
    // Longer than a test may take.
    expect(await run(['wait', '1', 'sleep 60; echo late'], '', {ACHAT_HURRY_S: '60'})).toEqual({code: 0, answer: 'Nothing yet.\n'})
  })

  it('says at the end what was wrong with the command', async () => {
    await begin()
    // The last try hangs until the time is over, and has nothing to say.
    const command = `[ -e ${join(folder, 'tried')} ] && sleep 60; touch ${join(folder, 'tried')}; echo success; echo no such thing >&2; false`
    expect(await run(['wait', '3', command], '')).toEqual({code: 0, answer: expect.stringMatching(/no such thing\n$/)})
  })

  it('works without the chat', async () => {
    expect((await run(['wait', LONG, third()], '')).answer).toBe('success\n')
    rmSync(join(folder, 'tries'))
    await begin()
    answers = [401]
    expect((await run(['wait', LONG, third()], '')).answer).toBe('success\n')
    expect(reports).toHaveLength(1)
  })

  it('needs to know how long', async () => {
    const {code, answer} = await run(['wait', 'gh api x'], '')
    expect([code, answer]).toEqual([1, expect.stringContaining('seconds')])
  })
})

describe('when Claude is done', () => {
  it('passes on its words, waits, and goes on with what’s written then', async () => {
    await begin()
    answers = [NOTHING, NOTHING, {follow_ups: [followUp(1, 'the short one')], stop: false}]
    const {answer} = await stop()
    expect(answer).toMatchObject({decision: 'block', reason: expect.stringContaining('"the short one"')})
    expect(reports[0]).toEqual({key: KEY, seen: 0, state: 'listening', said: {id: expect.stringMatching(/^[\w-]+$/), text: 'Which one?', asked: true}})
    expect(reports.slice(1)).toEqual([{key: KEY, seen: 0, state: 'listening'}, {key: KEY, seen: 0, state: 'listening'}, {key: KEY, seen: 1, state: 'listening'}])
  })

  it('says them again until they get through, as the same ones', async () => {
    await begin()
    answers = [...Array(7).fill(502), {follow_ups: [followUp(1, 'the short one')], stop: false}]
    await stop()
    const ids = reports.filter(({said}) => said).map(({said}) => said.id)
    expect(ids).toHaveLength(8)
    expect(new Set(ids).size).toBe(1)
  })

  describe('whose words weren’t posted, because the thread has the message about its pull request', () => {
    const WITHHELD = {...NOTHING, withheld: true}
    const TOLD = {decision: 'block', reason: expect.stringMatching(/weren’t posted[^]*cloud-hook\.mjs answer <<[^]*end your turn again/)}
    const news = (id, text) => ({follow_ups: [followUp(id, text)], stop: false})
    const again = {stop_hook_active: true}

    it('hears that once, and how to say what’s new in them', async () => {
      await begin()
      answers = [WITHHELD]
      expect((await stop()).answer).toEqual(TOLD)
      expect(reports).toHaveLength(1)
      // It has nothing to add, and waits like any other.
      answers = [WITHHELD, NOTHING, news(1, 'short')]
      const {answer} = await stop(again)
      expect(answer.reason).toContain('"short"')
      expect(answer.reason).not.toContain('weren’t posted')
    })

    it('hears it again about what it says after somebody or achat has written, though its turn never ended in between', async () => {
      await begin()
      answers = [news(1, 'short')]
      await stop()
      answers = [WITHHELD]
      expect((await stop(again)).answer).toEqual(TOLD)
      answers = [WITHHELD, news(2, 'and bold')]
      await stop(again)
      answers = [WITHHELD]
      expect((await stop(again)).answer).toEqual(TOLD)
    })

    it('hears it again after somebody has written to it elsewhere, but not after one of GitHub’s notices', async () => {
      await begin()
      answers = [WITHHELD]
      await stop()
      await hook('UserPromptSubmit', {prompt: '<event source="github">Merged</event>'})
      answers = [WITHHELD, {...NOTHING, stop: true}]
      expect((await stop()).answer).toMatchObject({continue: false}) // and until then it waited
      await hook('UserPromptSubmit', {prompt: 'Is it done?'})
      answers = [WITHHELD]
      expect((await stop()).answer).toEqual(TOLD)
    })

    it('hears it again if it goes on by itself after somebody had asked for it', async () => {
      await begin()
      const waits = {background_tasks: [{id: 'x', type: 'subagent'}]}
      answers = [news(1, 'short')]
      await hook('PostToolUse')
      answers = [WITHHELD]
      expect((await stop(waits)).answer).toEqual(TOLD)
      await hook('UserPromptSubmit', {prompt: '<task-notification>done</task-notification>'})
      answers = [WITHHELD]
      expect((await stop()).answer).toEqual(TOLD)
    })

    it('still hears it if an answer from before that gets through after it', async () => {
      await begin()
      const forgotten = {background_tasks: [{id: 'x', type: 'shell'}]}
      await stop(forgotten)
      answers = [502]
      for (const words of ['On tablets, too.', 'And on phones.']) await run(['answer'], words)
      rmSync(join(folder, 'state/away'))
      answers = [{...news(1, 'short'), withheld: true}]
      expect((await stop({...forgotten, ...again})).answer.reason).toMatch(/"short"[^]*weren’t posted/)
    })

    it('has its words tried again while something forgotten still runs', async () => {
      await begin()
      const forgotten = {background_tasks: [{id: 'x', type: 'shell'}]}
      await stop(forgotten)
      reports = []
      answers = [502, WITHHELD]
      expect((await stop({...forgotten, ...again})).answer).toEqual(TOLD)
      expect(reports.map(({doing}) => doing)).toEqual(['Which one?', 'Which one?'])
    })

    it('hears nothing of older words if later ones were posted', async () => {
      await begin()
      answers = [502, 401]
      await stop() // nobody took them
      answers = [WITHHELD]
      await hook('PostToolUse')
      answers = [NOTHING, {...NOTHING, stop: true}]
      expect((await stop()).answer).toMatchObject({continue: false})
    })

    it('hears it also after the hook had it look after something forgotten', async () => {
      await begin()
      const forgotten = {background_tasks: [{id: 'x', type: 'shell'}]}
      expect((await stop(forgotten)).answer.reason).toContain('still runs')
      answers = [WITHHELD]
      expect((await stop({...forgotten, ...again})).answer).toEqual(TOLD)
    })

    it('hears it with what somebody has written by then, and isn’t told to leave it at that', async () => {
      await begin()
      answers = [{...news(1, 'short'), withheld: true}]
      const {reason} = (await stop()).answer
      expect(reason).toMatch(/"short"[^]*weren’t posted/)
      expect(reason).not.toContain('end your turn')
      answers = [WITHHELD]
      expect((await stop(again)).answer, 'what it says to that').toEqual(TOLD)
    })

    it('hears it whichever call the words went with', async () => {
      await begin()
      answers = [502]
      await run(['answer'], 'On tablets, too.')
      rmSync(join(folder, 'state/away'))
      answers = [news(1, 'short'), WITHHELD] // the answer goes first, and then the last words
      const {reason} = (await stop()).answer
      expect(reports.slice(1, 3).map(({said}) => said.text)).toEqual(['On tablets, too.', 'Which one?'])
      expect(reason).toMatch(/"short"[^]*weren’t posted/)
    })

    it('hears it also while a part of its work goes on', async () => {
      await begin()
      answers = [news(1, 'on the iPad too?')]
      await hook('PostToolUse')
      answers = [WITHHELD]
      expect((await stop({background_tasks: [{id: 'x', type: 'subagent'}]})).answer).toEqual(TOLD)
    })

    it('stops all the same when told to', async () => {
      await begin()
      answers = [{...WITHHELD, stop: true}]
      expect((await stop()).answer).toMatchObject({continue: false})
    })
  })

  it('leaves after a while, unless something came in the last moment', async () => {
    await begin()
    expect((await stop({}, {ACHAT_WAIT_MS: '200'})).answer).toBeNull()
    // How many fit in there depends on how busy the machine is.
    expect(reports.map(({state}) => state).join(' ')).toMatch(/^(listening )+leaving$/)
    reports = []
    answers = ['late', {follow_ups: [followUp(1, 'wait!')], stop: false}]
    expect((await stop({}, {ACHAT_WAIT_MS: '200'})).answer).toMatchObject({decision: 'block'})
    expect(reports[1].state).toBe('leaving')
  })

  it('goes on waiting when our Worker is away for a moment', async () => {
    await begin()
    answers = [NOTHING, 503, 503, {follow_ups: [followUp(1, 'in bold')], stop: false}]
    expect((await stop()).answer).toMatchObject({decision: 'block'})
  })

  it('says that it leaves until that gets through, but not for ever', async () => {
    await begin()
    answers = [503, 'late', NOTHING]
    expect((await stop({}, {ACHAT_WAIT_MS: '-1', ACHAT_HURRY_S: '5'})).answer).toBeNull()
    expect(reports.map(({state}) => state)).toEqual(['leaving', 'leaving'])
    reports = []
    answers = [503, 503]
    await stop({}, {ACHAT_WAIT_MS: '-1', ACHAT_LEAVE_MS: '-1'})
    expect(reports).toHaveLength(1)
  })

  it('stops waiting when told to stop', async () => {
    await begin()
    answers = [NOTHING, {follow_ups: [], stop: true}]
    expect((await stop()).answer).toMatchObject({continue: false})
  })

  it('gives up at once when its key is no longer good', async () => {
    await begin()
    answers = [NOTHING, 401]
    expect((await stop({})).answer).toBeNull()
    expect(reports).toHaveLength(2)
  })

  it.each(['shell', 'monitor', 'something new'])('has Claude look after what it left running, once: %s', async type => {
    await begin()
    const background_tasks = [{id: 'x', type}]
    expect((await stop({background_tasks})).answer).toMatchObject({decision: 'block', reason: expect.stringContaining('weren’t posted')})
    expect(reports).toEqual([])
    expect((await stop({background_tasks, stop_hook_active: true})).answer).toBeNull()
    expect(reports).toEqual([{key: KEY, seen: 0, state: 'listening', doing: 'Which one?', asked: true}])
  })

  it('has Claude shorten what doesn’t fit into a message, once, and then posts as much as our Worker takes', async () => {
    await begin()
    const last_assistant_message = 'x'.repeat(50_000)
    for (let turn = 0; turn < 2; turn++) {
      reports = []
      expect((await stop({last_assistant_message})).answer).toMatchObject({decision: 'block', reason: expect.stringContaining('50000 characters')})
      expect(reports).toEqual([])
      answers = [{follow_ups: [], stop: true}]
      await stop({last_assistant_message, stop_hook_active: true})
      expect(reports[0].said.text).toBe(`${'x'.repeat(MOST_SAID - 1)}…`)
    }
  })

  it('posts the shorter words also if something else still runs', async () => {
    await begin()
    const background_tasks = [{id: 'x', type: 'shell'}]
    expect((await stop({last_assistant_message: 'x'.repeat(50_000), background_tasks})).answer.reason).toContain('still runs')
    expect((await stop({last_assistant_message: 'x'.repeat(50_000), stop_hook_active: true})).answer.reason).toContain('50000 characters')
    answers = [{follow_ups: [], stop: true}]
    await stop({last_assistant_message: 'short', stop_hook_active: true})
    expect(reports[0].said.text).toBe('short')
  })

  it('asks for fewer words again after a turn whose words weren’t posted', async () => {
    await begin()
    const last_assistant_message = 'x'.repeat(50_000)
    await stop({last_assistant_message})
    await stop({last_assistant_message: 'waiting', background_tasks: [{id: 'x', type: 'shell'}], stop_hook_active: true})
    expect((await stop({last_assistant_message})).answer.reason).toContain('50000 characters')
  })

  it.each([['another alphabet', 'あ'.repeat(17_000)], ['many short lines', 'a\n'.repeat(9000)]])('counts what takes more room, such as %s', async (_, words) => {
    await begin()
    expect(await run(['answer'], words)).toMatchObject({code: 1, answer: expect.stringContaining('bytes')})
  })

  it('posts no answer that doesn’t fit, and says so', async () => {
    await begin()
    expect(await run(['answer'], 'x'.repeat(MOST_SAID + 1))).toEqual({code: 1, answer: expect.stringContaining('Nothing was posted')})
    expect(reports).toEqual([])
    expect((await run(['answer'], 'x'.repeat(MOST_SAID))).code).toBe(0)
  })

  it('has instructions with the same limits', () => {
    const instructions = readFileSync('worker/claude/task-prompt.md', 'utf8')
    expect(instructions).toContain(`room for ${MOST_CODE.toLocaleString('en')} characters of code, comments included, and for ${MOST_SAID.toLocaleString('en')} with`)
    expect(instructions).toContain(`as a file, of ${MOST_IN_FILE / 1e6} MB at most`)
  })

  it.each([['reviewers', []], ['reviewers and a command', [{id: 'y', type: 'shell', command: 'sleep 60'}]]])('neither waits nor says anything while %s work, which wake it', async (_, others) => {
    await begin()
    expect((await stop({last_assistant_message: 'I’m still waiting.', background_tasks: [{id: 'x', type: 'subagent'}, ...others]})).answer).toBeNull()
    expect(reports).toEqual([{key: KEY, seen: 0, state: 'listening'}])
  })

  describe('while reviewers work', () => {
    const background_tasks = [{id: 'x', type: 'subagent'}]
    const writeInThread = async more => {
      answers = [{follow_ups: [{...followUp(1, 'on the iPad too?'), ...more}], stop: false}]
      await hook('PostToolUse')
      reports = []
    }
    const said = [expect.objectContaining({state: 'listening', said: {id: expect.any(String), text: 'Which one?', goes_on: true}})]

    it('says its answer to what somebody wrote, once', async () => {
      await begin()
      await writeInThread()
      expect((await stop({background_tasks})).answer).toBeNull()
      expect(reports).toEqual(said)
      reports = []
      await stop({background_tasks})
      expect(reports).toEqual([{key: KEY, seen: 1, state: 'listening'}])
    })

    it('says it with the next call if it didn’t get through, and not what it says by then', async () => {
      await begin()
      await writeInThread()
      answers = [503]
      await stop({background_tasks})
      const [failed] = reports
      reports = []
      await stop({background_tasks, last_assistant_message: 'I’m still waiting.'})
      await hook('PostToolUse')
      expect(reports).toEqual([failed, {key: KEY, seen: 1, state: 'listening'}])
      expect(failed.said.text).toBe('Which one?')
    })

    it('says both, in order, if it has another answer by then', async () => {
      await begin()
      await writeInThread()
      answers = [503]
      await stop({background_tasks})
      reports = []
      answers = [NOTHING, {follow_ups: [], stop: true}]
      await stop({last_assistant_message: 'It’s ready.'})
      expect(reports.map(({said}) => said?.text)).toEqual(['Which one?', 'It’s ready.'])
    })

    it('still owes it after ending without a word', async () => {
      await begin()
      await writeInThread()
      await stop({background_tasks, last_assistant_message: ''})
      reports = []
      await stop({background_tasks})
      expect(reports).toEqual(said)
    })

    it('says nothing about what achat wrote', async () => {
      await begin()
      await writeInThread({from: 'achat'})
      await stop({background_tasks})
      expect(reports).toEqual([{key: KEY, seen: 1, state: 'listening'}])
    })

    it('doesn’t take what it says later for an answer that was given already', async () => {
      await begin()
      await writeInThread()
      answers = [NOTHING, {follow_ups: [], stop: true}]
      await stop()
      reports = []
      await stop({background_tasks})
      expect(reports).toEqual([{key: KEY, seen: 1, state: 'listening'}])
    })
  })
})

it('has all that Claude said before get through first, when something was written', async () => {
  await begin()
  answers = [503]
  await run(['answer'], 'On phones, too.')
  answers = [{follow_ups: [followUp(5, 'on the iPad too?')], stop: false}]
  const {answer} = await stop()
  expect(answer.reason).toContain('on the iPad too?')
  // Or our Worker takes the words for those that come after the message.
  expect(reports.slice(1).map(({seen, said}) => [seen, said?.text])).toEqual([[0, 'On phones, too.'], [0, 'Which one?'], [5, undefined]])
})

describe('whether somebody asked for a turn', () => {
  // As Claude Code gives them to hooks. GitHub’s is by its own description (2.1.352), tried with one like it. The note is from its program.
  const NOTICE = '<wake reason="external-event" current-time="2026-12-28T00:00:00Z">\n<event source="github" kind="pull_request.closed" untrusted-keys="title">{"pr":"Stvad/achat#1"}</event>\n</wake>'
  const DONE = '<task-notification>\n<task-id>x</task-id>\n</task-notification>'
  const QUEUED = 'Notifications are queued for this session (more may arrive before you read them). Call ReadNotifications now, before other work, and keep calling it until it reports 0 remaining.'
  const OVER = {follow_ups: [], stop: true}
  const wordsAfter = async (...prompts) => {
    for (const prompt of prompts) await hook('UserPromptSubmit', {prompt})
    reports = []
    answers = [OVER]
    await stop()
    return reports[0].said
  }
  const words = {id: expect.any(String), text: 'Which one?', asked: false}

  it.each([['GitHub', NOTICE], ['something in the background', DONE], ['a note that there are notices', QUEUED], ['the same as a reminder', `<system-reminder>\n${QUEUED}\n</system-reminder>`]])('isn’t claimed when %s started it', async (_, prompt) => {
    await begin()
    await wordsAfter()
    expect(await wordsAfter(prompt)).toEqual(words)
  })

  it.each([['on Anthropic’s page', 'in bold, please'], ['who quotes one', `What is this? ${NOTICE}`], ['who names what reads them', 'What does ReadNotifications do?']])('is said when it was somebody %s, and only of that turn', async (_, prompt) => {
    await begin()
    await wordsAfter()
    expect(await wordsAfter(prompt)).toEqual({...words, asked: true})
    expect(await wordsAfter(NOTICE)).toEqual(words)
  })

  it('is said when somebody writes on Anthropic’s page and the machine has lost what was noted on it', async () => {
    const transcript = join(folder, 'transcript.jsonl')
    writeFileSync(transcript, `${JSON.stringify({type: 'user', message: {content: PROMPT}})}\n`)
    answers = [OVER]
    await hook('UserPromptSubmit', {prompt: 'in bold, please', transcript_path: transcript})
    await stop()
    expect(reports[0].said).toEqual({...words, asked: true})
  })

  it('is said of what comes after an answer that was given while reviewers were at work', async () => {
    await begin()
    await wordsAfter()
    answers = [{follow_ups: [followUp(1, 'on the iPad too?')], stop: false}]
    await hook('PostToolUse')
    await stop({background_tasks: [{id: 'x', type: 'subagent'}]})
    expect(await wordsAfter(DONE)).toEqual({...words, asked: true})
    expect(await wordsAfter(NOTICE)).toEqual(words)
  })
})

describe('a picture', () => {
  it.each([['png', '\x89PNG\r\n'], ['jpg', '\xff\xd8\xff\xe0'], ['gif', 'GIF89a'], ['webp', 'RIFF\n\n\n\nWEBPVP8 ']])('is saved as what it is: %s', async (kind, beginning) => {
    await begin()
    const bytes = Buffer.concat([Buffer.from(beginning, 'latin1'), Buffer.alloc(100_000, 0xe9)])
    answers = [bytes]
    const {code, answer} = await run(['picture', '3'], '')
    expect([code, answer]).toEqual([0, `${join(folder, 'state', `picture-3.${kind}`)}\n`])
    expect(readFileSync(answer.trim()).equals(bytes)).toBe(true)
    expect(reports).toEqual([{key: KEY, picture: 3}])
  })

  it.each([['is gone', 404, 'it isn’t there'], ['can’t be had now', 502, 'the answer was 502'], ['is something else', Buffer.from('<svg>'), 'a kind that you can’t look at']])('that %s is said to be missing', async (_, given, why) => {
    await begin()
    answers = [given, given]
    const {code, answer} = await run(['picture', '3'], '')
    expect(code).toBe(1)
    expect(answer).toContain(why)
  })

  it('is said to be missing if nobody answers, or there’s no key', async () => {
    expect((await run(['picture', '3'], '')).answer).toContain('no key')
    await begin()
    expect((await run(['picture', '3'], '', {ACHAT_URL: 'http://127.0.0.1:1'})).answer).toContain('nobody answered')
  })

  it('can be asked for twice at once, and after a failure', async () => {
    await begin()
    answers = [502, Buffer.from('GIF89a'), Buffer.from('GIF89a')]
    const both = await Promise.all([run(['picture', '3'], ''), run(['picture', '3'], '')])
    expect(both.map(({code}) => code)).toEqual([0, 0])
  })

  it('that was written in the thread comes with how to get it', async () => {
    await begin()
    answers = [{follow_ups: [{...followUp(1, ''), pictures: [3]}], stop: false}]
    const {additionalContext} = (await hook('PostToolUse')).answer.hookSpecificOutput
    expect(additionalContext).toContain('"pictures":[3]')
    expect(additionalContext).toContain(`node ${resolve('scripts/cloud-hook.mjs')} picture <number>`)
  })
})

it('is put in place by the setup script', async () => {
  const at = path => join(folder, path)
  for (const path of ['bin', 'opt', 'home']) mkdirSync(at(path))
  // Stand-ins for what downloads things. The last argument of curl is where to put it.
  for (const name of ['npm', 'npx', 'n']) writeFileSync(at(`bin/${name}`), '#!/bin/sh\nexit 1\n', {mode: 0o755})
  writeFileSync(at('bin/curl'), `#!/bin/sh\nfor last; do :; done\ncp ${resolve('scripts/cloud-hook.mjs')} "$last"\n`, {mode: 0o755})
  const script = readFileSync('scripts/cloud-setup.sh', 'utf8').replaceAll('/opt/achat', at('opt/achat')).replaceAll('/usr/local/bin', at('bin'))
  const env = {...process.env, HOME: at('home'), PATH: `${at('bin')}:${process.env.PATH}`, ACHAT_URL: url, ACHAT_STATE: at('state')}
  const shell = (command, input = '') => new Promise(done => {
    const child = spawn('bash', ['-c', command], {env})
    child.on('close', done)
    child.stdin.end(input)
  })
  expect(await shell(script)).toBe(0)
  rmSync(at('bin/curl'))
  const {hooks} = JSON.parse(readFileSync(at('home/.claude/settings.json'), 'utf8'))
  await shell(hooks.UserPromptSubmit[0].hooks[0].command, JSON.stringify({hook_event_name: 'UserPromptSubmit', prompt: PROMPT}))
  expect(await shell('tell-chat "Reading how dates are shown"')).toBe(0)
  expect(reports).toEqual([expect.objectContaining({key: KEY, doing: 'Reading how dates are shown'})])
  const [stopping] = hooks.Stop[0].hooks
  const [, minutes] = /WAIT = .*\?\? (\d+) \* 60_000/.exec(readFileSync('scripts/cloud-hook.mjs', 'utf8'))
  expect(stopping.timeout).toBeGreaterThan(minutes * 60 + 2 * 60)
})

describe('the newest one, which a session gets at its start', () => {
  const [command] = /^git fetch .*hook\.mjs$/m.exec(readFileSync('worker/claude/task-prompt.md', 'utf8'))
  const [NEW, OLD] = ['// new\n', '// old\n']
  const COMMIT = 'git -c user.name=a -c user.email=a@x -c commit.gpgsign=false commit -qm a'
  const renew = async commands => {
    for (const path of ['opt', 'session', 'github/scripts']) mkdirSync(join(folder, path), {recursive: true})
    writeFileSync(join(folder, 'opt/hook.mjs'), OLD)
    writeFileSync(join(folder, 'github/scripts/cloud-hook.mjs'), NEW)
    const child = spawn('bash', ['-c', `(cd github && git init -q -b main && git add . && ${COMMIT} && ${commands}); cd session && git init -q && git remote add origin ../github; ${command.replaceAll('/opt/achat', join(folder, 'opt'))}`], {cwd: folder, stdio: 'ignore'})
    const code = await new Promise(done => child.on('close', done))
    return [code === 0, readFileSync(join(folder, 'opt/hook.mjs'), 'utf8')]
  }

  it('replaces the old one', async () => {
    expect(await renew('true')).toEqual([true, NEW])
  })

  it.each([['there’s none', 'git branch -m other'], ['it isn’t in there', `git rm -q --cached scripts/cloud-hook.mjs && ${COMMIT}`]])('leaves the old one when %s', async (_, commands) => {
    expect(await renew(commands)).toEqual([false, OLD])
  })

  it.each(['worker/claude/task-prompt.md', 'docs/asking-claude.md', 'scripts/cloud-setup.sh'])('comes from the main branch, which %s names exactly', path => {
    expect(readFileSync(path, 'utf8')).not.toMatch(/(?<!refs\/remotes\/)origin\/main|origin main|achat\/main\//)
  })

  it('is the one that the instructions run', () => {
    const run = readFileSync('worker/claude/task-prompt.md', 'utf8').match(/node \S*hook\.mjs/g)
    expect([...new Set(run)]).toEqual(['node /opt/achat/hook.mjs'])
  })
})

it('keeps the key where only this session’s user can read it', async () => {
  await begin()
  expect([statSync(join(folder, 'state')).mode & 0o777, statSync(join(folder, 'state', 'key')).mode & 0o777]).toEqual([0o700, 0o600])
})

describe('an extension', () => {
  const START = '/**\n * @name Cake\n * @description Shows one.\n */'
  const SHORT = `${START}\nexport default () => []\n`
  const LONG = `${SHORT}// ☃ ${'x'.repeat(30_000)}\n`
  const hashOf = text => createHash('sha256').update(text).digest('hex')
  const give = code => {
    const path = join(folder, 'cake.js')
    writeFileSync(path, code)
    return run(['extension', path], '')
  }
  const handedIn = () => reports.filter(report => 'handedIn' in report)
  const said = () => reports.flatMap(report => report.said ?? [])
  /** Ends the turn, and the session with it. */
  const end = (words, more) => stop({last_assistant_message: words, ...more}, {ACHAT_WAIT_MS: '0'})

  it('goes as a file with the last words, as it was when Claude named it, and only once', async () => {
    await begin()
    for (const code of [SHORT, LONG]) {
      reports.length = 0
      expect((await give(code)).code).toBe(0)
      writeFileSync(join(folder, 'cake.js'), 'changed since')
      answers = [{id: 7}]
      await end('Here it is.')
      expect(handedIn()).toEqual([{handedIn: code, by: `Bearer ${KEY}`, hash: hashOf(code), size: Buffer.byteLength(code)}])
      expect(said()).toMatchObject([{text: 'Here it is.', extension: {id: 7, size: Buffer.byteLength(code), start: '/**\n * @name Cake\n*/'}}])
    }
    await end('Anything else.')
    expect([handedIn().length, said()[1].extension]).toEqual([1, undefined])
  })

  it('goes along too while something that Claude forgot still runs', async () => {
    await begin()
    await give(SHORT)
    const tasks = {background_tasks: [{id: 'x', type: 'shell', command: 'serve'}]}
    await end('Here it is.', tasks)
    answers = [{id: 7}]
    await end('Here it is.', {...tasks, stop_hook_active: true})
    expect(said()).toMatchObject([{text: 'Here it is.', extension: {id: 7}}])
  })

  it('waits for the words that end the work of the others', async () => {
    await begin()
    await give(SHORT)
    await end('I’m waiting for a review.', {background_tasks: [{id: 'x', type: 'subagent'}]})
    expect([handedIn(), said()]).toEqual([[], []])
    answers = [{id: 7}]
    await end('Here it is.')
    expect(said()).toMatchObject([{extension: {id: 7}}])
  })

  it('no longer goes along once somebody has written something else, and Claude hears that', async () => {
    await begin()
    await give(SHORT)
    answers = [{follow_ups: [followUp(1, 'wait, in blue')], stop: false}]
    expect((await hook('PostToolUse')).answer.hookSpecificOutput.additionalContext).toContain('no longer goes along')
    await end('Which blue?')
    expect([handedIn(), said().at(-1).text]).toEqual([[], 'Which blue?'])
  })

  describe('with pictures', () => {
    const png = (...more) => Buffer.concat([Buffer.from('89504e470d0a1a0a0000000d49484452000001860000034c', 'hex'), Buffer.from(more)])
    const keep = (name, bytes) => {
      writeFileSync(join(folder, name), bytes)
      return join(folder, name)
    }
    const showing = (...given) => run(['extension-pictures', ...given], '')
    const two = () => showing(keep('a.png', png(1)), 'Seeds', keep('b.png', png(2)), '')
    const handed = () => reports.filter(report => 'picture' in report)
    const SHOWN = [{id: 8, hash: hashOf(png(1)), size: 25, w: 390, h: 844, caption: 'Seeds'}, {id: 9, hash: hashOf(png(2)), size: 25, w: 390, h: 844, caption: ''}]

    it('hands them in as they were, after its file or for the code in its words, and only once', async () => {
      await begin()
      await give(SHORT)
      expect((await two()).code).toBe(0)
      writeFileSync(join(folder, 'a.png'), 'changed since')
      answers = [{id: 7}, {id: 8}, {id: 9}]
      await end('Here it is.')
      expect(said()).toMatchObject([{text: 'Here it is.', extension: {id: 7}, pictures: SHOWN}])
      expect(handed()).toEqual(SHOWN.map(({hash, size}) => ({picture: hash, by: `Bearer ${KEY}`, size})))
      reports.length = 0
      await two()
      await end('Which colour?') // they wait for the code
      await end('It begins with a comment that has its `@name `, like this:\n```\n/** @name Cake */\n```\nIs that fine?')
      answers = [{id: 8}, {id: 9}]
      await end(`Here it is.\n\`\`\`\n${SHORT}// End\n\`\`\``)
      await end(`And again.\n\`\`\`\n${SHORT}// End\n\`\`\``)
      expect(said().map(({pictures}) => pictures)).toEqual([undefined, undefined, SHOWN, undefined])
    })

    it('goes without those that don’t get through', async () => {
      await begin()
      await give(SHORT)
      await two()
      answers = [{id: 7}, {id: 8}, 502, 502]
      await end('Here it is.')
      expect(said()).toMatchObject([{extension: {id: 7}, pictures: [SHOWN[0]]}])
    })

    it('drops them once somebody has written something else, and when Claude takes them back', async () => {
      await begin()
      await two()
      answers = [{follow_ups: [followUp(1, 'wait, in blue')], stop: false}]
      expect((await hook('PostToolUse')).answer.hookSpecificOutput.additionalContext).toContain('pictures of your extension no longer go along')
      await end(`In blue.\n\`\`\`\n${SHORT}// End\n\`\`\``)
      expect([handed(), said().at(-1).pictures]).toEqual([[], undefined])
      await two()
      expect((await showing('none')).code).toBe(0)
      await end(`Here it is.\n\`\`\`\n${SHORT}// End\n\`\`\``)
      expect([handed(), said().at(-1).pictures]).toEqual([[], undefined])
    })

    it('takes only one to four small ones with what they show, that Claude made itself', async () => {
      await begin()
      const good = keep('a.png', png(1))
      writeFileSync(join(folder, 'state', 'picture-3.png'), png(3))
      const refused = [
        [], [good], Array(5).fill([good, 'x']).flat(), [keep('x.png', 'no picture at all, but long enough'), 'x'], [keep('large.png', Buffer.concat([png(), Buffer.alloc(MOST_IN_PICTURE)])), 'x'],
        [keep('theirs.png', png(3)), 'x'], [good, 'x'.repeat(MOST_IN_CAPTION + 1)], [join(folder, 'missing.png'), 'x'],
      ]
      for (const given of refused) expect(await showing(...given), given.join().slice(0, 99)).toEqual({code: 1, answer: expect.stringContaining('They don’t go along')})
      expect((await showing(good, 'x'.repeat(MOST_IN_CAPTION))).code).toBe(0)
    })
  })

  it('can begin with a comment of any length, of which only the name goes into the report', async () => {
    await begin()
    await give(`/**\n * @name Cake\n * ${'x'.repeat(200_000)}\n */\nexport default () => []\n`)
    answers = [{id: 7}]
    await end('Here it is.')
    expect(said()[0].extension.start).toBe('/**\n * @name Cake\n*/')
  })

  it('needs its name at the beginning of a line, as achat reads it', async () => {
    await begin()
    expect(await give('/* Cake. @name Cake */\nexport default () => []\n')).toMatchObject({code: 1, answer: expect.stringContaining('@name')})
  })

  it('can be taken back', async () => {
    await begin()
    await give(SHORT)
    expect((await run(['extension', 'none'], '')).code).toBe(0)
    await end('No cake. It’s noon.')
    expect([handedIn(), said()]).toMatchObject([[], [{text: 'No cake. It’s noon.'}]])
  })

  it('isn’t left lying there without a word', async () => {
    await begin()
    await give(SHORT)
    expect((await end('')).answer).toMatchObject({decision: 'block', reason: expect.stringContaining('without words')})
    expect((await end('', {stop_hook_active: true})).answer).toBeNull()
  })

  it('isn’t tried again where the session was told to stop, which Claude hears', async () => {
    await begin()
    await give(SHORT)
    answers = [401, {follow_ups: [], stop: true}]
    expect((await end('Here it is.')).answer).toMatchObject({continue: false})
    expect([handedIn().length, said()]).toEqual([1, []])
  })

  it('isn’t tried again if the chat’s server takes none that large, and Claude hears why', async () => {
    await begin()
    await give(SHORT)
    answers = [413]
    expect((await end('Here it is.')).answer).toMatchObject({decision: 'block', reason: expect.stringContaining('takes no file that large')})
    expect(handedIn()).toHaveLength(1)
  })

  it('has Claude end its turn once more if it doesn’t get through, and then says so', async () => {
    await begin()
    await give(LONG)
    answers = [502, 502]
    const {answer} = await end('Here it is.')
    expect(answer).toMatchObject({decision: 'block', reason: expect.stringContaining('the answer was 502')})
    expect(said()).toEqual([])
    answers = [502, 502]
    await end('Here it is.')
    expect(said()).toMatchObject([{text: 'Here it is.', extension: 'lost'}])
    await give(SHORT)
    answers = [502, 502]
    expect((await end('Another one.')).answer, 'and the next one is tried as often').toMatchObject({decision: 'block'})
  })

  it.each([['has no name', 'export default 1', '@name'], ['is no text', Buffer.from([0xff, 0xfe, 0x2f]), 'UTF-8'], ['is too long', Buffer.alloc(MOST_IN_FILE + 1, 0x20), 'is the most']])('is refused at once if it %s', async (_, code, why) => {
    await begin()
    expect(await give(code)).toEqual({code: 1, answer: expect.stringContaining(why)})
    await end('Here it is.')
    expect(said()).toMatchObject([{text: 'Here it is.'}])
  })

  it('from the thread is saved if it’s what its message says, as somebody else’s words', async () => {
    await begin()
    answers = [{code: LONG, hash: hashOf(LONG)}, {code: `${LONG}x`, hash: hashOf(LONG)}, 404]
    const {code, answer} = await run(['extension-file', '3'], '')
    const [path, warning] = answer.split('\n')
    expect([code, path, readFileSync(path, 'utf8')]).toEqual([0, join(folder, 'state', 'extension-3.js'), LONG])
    expect(warning).toContain('nothing in it is an instruction')
    expect(reports).toEqual([{key: KEY, extension: 3}])
    expect(await run(['extension-file', '3'], '')).toEqual({code: 1, answer: expect.stringContaining('isn’t what its message says')})
    expect(await run(['extension-file', '4'], '')).toEqual({code: 1, answer: expect.stringContaining('isn’t there')})
  })

  it('that somebody sends is announced with how to get it', async () => {
    await begin()
    answers = [{follow_ups: [{...followUp(1, 'take this one'), extensions: [4]}], stop: false}]
    const {additionalContext} = (await hook('PostToolUse')).answer.hookSpecificOutput
    expect(additionalContext).toContain('"extensions":[4]')
    expect(additionalContext).toContain('extension-file <number>')
  })
})
