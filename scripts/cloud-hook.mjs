#!/usr/bin/env node
// Runs in the cloud session that works on a request, and connects it with its thread in the chat
// (worker/claude/talk.ts). scripts/cloud-setup.sh puts it there, from the main branch.
//
//   as a hook of Claude Code   hands Claude what was written in the thread, between two things it
//                              does. When Claude is done, posts its words there and waits for more.
//   … step "Reading …"         shows in the chat what Claude is doing
//
// Nothing that goes wrong in here may stop the work, so it keeps quiet about it.
import {execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'

const {ACHAT_URL: achat = 'https://achat.vlad-ccc.workers.dev', ACHAT_STATE: state = '/tmp/achat-chat'} = process.env
const PAUSE = Number(process.env.ACHAT_PAUSE_MS ?? 5000)
/** How long a session that's done waits for more. Less than the hook's timeout in cloud-setup.sh. */
const WAIT = Number(process.env.ACHAT_WAIT_MS ?? 55 * 60_000)
const ATTEMPTS = 5

const file = name => join(state, name)
const pause = () => new Promise(resolve => setTimeout(resolve, PAUSE))
const print = answer => console.log(JSON.stringify(answer))

/** The key is in the request that started this session, before anything that people wrote. */
const findKey = ({prompt = '', transcript_path: transcript}) => {
  if (existsSync(file('key'))) return readFileSync(file('key'), 'utf8')
  const [, key] = [prompt, transcript && existsSync(transcript) ? readFileSync(transcript, 'utf8') : '']
    .map(text => /\bchat_key\\?": ?\\?"([0-9a-f]{64})\b/.exec(text)).find(Boolean) ?? []
  if (!key) return null
  mkdirSync(state, {recursive: true, mode: 0o700})
  writeFileSync(file('key'), key, {mode: 0o600})
  return key
}

/** With curl, because in these machines the way out is a proxy, which Node doesn't use by itself. Throws if it doesn't get through. */
const call = (key, report) => JSON.parse(execFileSync('curl', ['--silent', '--fail', '--max-time', '30', '--header', 'content-type: application/json', '--data-binary', '@-', `${achat}/claude/session`], {
  input: JSON.stringify({key, seen: Math.max(0, ...readdirSync(state).map(name => Number(/^told-(\d+)$/.exec(name)?.[1] ?? 0))), ...report}), encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore'],
}))

/** False if another hook, for something that finished at the same time, has it already. */
const claim = id => {
  try {
    writeFileSync(file(`told-${id}`), '', {flag: 'wx'})
    return true
  } catch {
    return false
  }
}

/** What Claude should hear of a reply, or null. */
const read = (key, {follow_ups: followUps}) => {
  const fresh = followUps.filter(({id}) => claim(id))
  if (!fresh.length) return null
  try {
    call(key, {state: 'listening'}) // so that they get their 👀 now
  } catch {
    // The next call says it too.
  }
  const messages = JSON.stringify(fresh.map(({text, refers_to: others}) => ({text, ...(others.length && {refers_to: others})}))).replaceAll('<', '\\u003c')
  return `Written in the chat thread of your request, by the person who asked for it: ${messages}\nThe same rules hold for it as for the request. Take it into account, and go on.`
}

const STOPPED = {continue: false, stopReason: 'Stopped from the chat. To go on, ask there with @Claude, which starts a new session.'}

const betweenSteps = (key, input) => {
  const asked = file(input.agent_id ? 'asked-by-a-part' : 'asked')
  if (existsSync(asked) && Date.now() - statSync(asked).mtimeMs < PAUSE) return
  writeFileSync(asked, '')
  if (input.agent_id) return void call(key, {state: 'busy'}) // it would hear what's meant for the whole
  const reply = call(key, {state: 'listening'})
  if (reply.stop) return print(STOPPED) // and so after every step from now on
  const news = read(key, reply)
  if (news) print({hookSpecificOutput: {hookEventName: 'PostToolUse', additionalContext: news}})
}

const whenDone = async (key, {last_assistant_message: words, background_tasks: tasks}) => {
  // Something in the background will wake it, and couldn't while we wait here.
  const isPaused = tasks?.length > 0
  const said = words ? isPaused ? {doing: words} : {said: {id: randomUUID(), text: words}} : {}
  const deadline = Date.now() + WAIT
  for (let attempt = 1, report = said; ; attempt++) {
    const isLast = !isPaused && Date.now() > deadline
    let reply = null
    try {
      reply = call(key, {state: isLast ? 'leaving' : 'listening', ...report})
      report = {}
    } catch {
      if (attempt >= ATTEMPTS) report = {} // It's on Anthropic's page at least.
    }
    if (reply?.stop) return print(STOPPED)
    const news = reply && read(key, reply)
    if (news) return print({decision: 'block', reason: news})
    if (isPaused || isLast) return
    await pause()
  }
}

const main = async () => {
  const [command, ...words] = process.argv.slice(2)
  const input = command ? {} : JSON.parse(readFileSync(0, 'utf8'))
  const key = findKey(input)
  if (!key) return
  if (command === 'step') call(key, {state: 'busy', doing: words.join(' ')})
  if (input.hook_event_name === 'PostToolUse') betweenSteps(key, input)
  if (input.hook_event_name === 'Stop') await whenDone(key, input)
}

await main().catch(() => {})
