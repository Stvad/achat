#!/usr/bin/env node
// Runs in the cloud session that works on a request, and connects it with its thread in the chat
// (worker/claude/talk.ts). scripts/cloud-setup.sh puts it there, from the main branch.
//
//   as a hook of Claude Code   hands Claude what was written in the thread, between two things it
//                              does. When Claude is done, posts its words there and waits for more.
//   … step "Reading …"         shows in the chat what Claude is doing
//   … picture 3                saves a picture from the thread, and prints where it is
//
// Nothing that goes wrong in here may stop the work, so it keeps quiet about it, except when Claude
// asked for a picture.
import {execFileSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs'
import {join} from 'node:path'

const {ACHAT_URL: achat = 'https://achat.vlad-ccc.workers.dev', ACHAT_STATE: folder = '/tmp/achat-chat'} = process.env
const PAUSE = Number(process.env.ACHAT_PAUSE_MS ?? 5000)
/** How long a session that's done waits for more. Anthropic ends one that has been silent for 24 minutes
 *  (measured on 2026-12-26, 13 times), and then nobody would say in the chat that it's gone. */
const WAIT = Number(process.env.ACHAT_WAIT_MS ?? 20 * 60_000)
/** And how long it then tries to say that it leaves. */
const LEAVE = Number(process.env.ACHAT_LEAVE_MS ?? 3 * 60_000)
/** Between two steps nobody should wait long for us, nor again right after that. */
const HURRY_S = Number(process.env.ACHAT_HURRY_S ?? 8)
const BACK_OFF = 60_000
const MAX_WORDS = 6000 // as many as our Worker posts
const MAX_CONTEXT = 9000 // Claude Code cuts off more than 10,000 characters

const file = name => join(folder, name)
const pause = () => new Promise(resolve => setTimeout(resolve, PAUSE))
const print = answer => console.log(JSON.stringify(answer))
const isYounger = (name, ms) => existsSync(file(name)) && Date.now() - statSync(file(name)).mtimeMs < ms

/** The key is in the request that started this session, before anything that people wrote. */
const findKey = ({prompt = '', transcript_path: transcript}) => {
  if (existsSync(file('key'))) return readFileSync(file('key'), 'utf8')
  const [, key] = [prompt, transcript && existsSync(transcript) ? readFileSync(transcript, 'utf8') : '']
    .map(text => /\bchat_key\\?": ?\\?"([0-9a-f]{64})\b/.exec(text)).find(Boolean) ?? []
  if (!key) return null
  mkdirSync(folder, {recursive: true, mode: 0o700})
  writeFileSync(file('key'), key, {mode: 0o600})
  return key
}

class Unwelcome extends Error {}
/** With curl, because in these machines the way out is a proxy, which Node doesn't use by itself.
 *  Throws if it doesn't get through. */
const post = (path, body, seconds, ...options) => {
  const output = execFileSync('curl', ['--silent', '--max-time', String(seconds), ...options, '--write-out', '\n%{http_code}', '--header', 'content-type: application/json', '--data-binary', '@-', `${achat}/claude/${path}`],
    {input: JSON.stringify(body), encoding: 'utf8', stdio: ['pipe', 'pipe', 'ignore']})
  const end = output.lastIndexOf('\n')
  return {status: output.slice(end + 1), text: output.slice(0, end)}
}
/** Has Claude's words posted with the next calls, until one gets through. The id keeps them from being posted twice. */
const answer = text => {
  writeFileSync(file(`unsaid-${Date.now()}`), JSON.stringify({id: randomUUID(), text}))
  rmSync(file('owes-an-answer'), {force: true})
}
/** Throws `Unwelcome` if the key is no longer good. */
const call = (key, report, seconds = 30) => {
  const [unsaid] = readdirSync(folder).filter(name => name.startsWith('unsaid-')).sort()
  const said = unsaid && {said: JSON.parse(readFileSync(file(unsaid), 'utf8'))}
  const seen = Math.max(0, ...readdirSync(folder).map(name => Number(/^told-(\d+)$/.exec(name)?.[1] ?? 0)))
  const {status, text} = post('session', {key, seen, ...report, ...said}, seconds)
  if (status !== '200') throw new (status === '401' ? Unwelcome : Error)(status)
  if (unsaid) rmSync(file(unsaid), {force: true})
  return JSON.parse(text)
}

/** By how a file begins, because its sender chose everything that's said about it. */
const KINDS = {png: /^\x89PNG/, jpg: /^\xff\xd8\xff/, gif: /^GIF8/, webp: /^RIFF[^]{4}WEBP/}
const NOBODY = 'nobody answered, or it’s too large'
/** Saves a picture and returns where. Throws if it can't, saying why. */
const savePicture = (key, id) => {
  const arriving = file(`arriving-${randomUUID()}`) // the same one may be asked for twice at once
  const {status} = post('picture', {key, picture: id}, 90, '--retry', '1', '--max-filesize', '50M', '--output', arriving)
  if (status === '000') throw new Error(NOBODY) // some versions of curl call that a success
  if (status !== '200') throw new Error(status === '404' ? 'it isn’t there' : `the answer was ${status}`)
  const start = readFileSync(arriving).toString('latin1', 0, 12)
  const [kind] = Object.entries(KINDS).find(([, beginning]) => beginning.test(start)) ?? []
  if (!kind) throw new Error('it’s of a kind that you can’t look at')
  const path = file(`picture-${id}.${kind}`)
  renameSync(arriving, path)
  return path
}
const callBetweenSteps = (key, report) => {
  if (isYounger('away', BACK_OFF)) throw new Error('It didn’t answer a moment ago')
  try {
    return call(key, report, HURRY_S)
  } catch (error) {
    writeFileSync(file('away'), '')
    throw error
  }
}

/** False if another hook, for something that finished at the same time, has it already. */
const claim = id => {
  try {
    writeFileSync(file(`told-${id}`), '', {flag: 'wx'})
    return true
  } catch {
    return false
  }
}

/** Takes what's new in a reply, tells our Worker, and returns what Claude should hear, or null. */
const takeNews = (key, {follow_ups: followUps}) => {
  const fresh = followUps.filter(({id}) => claim(id))
  if (!fresh.length) return null
  if (fresh.some(({from}) => from !== 'achat')) writeFileSync(file('owes-an-answer'), '')
  try {
    call(key, {state: 'listening'}, HURRY_S) // so that they get their 👀 now
  } catch {
    // The next call says it too.
  }
  const messages = JSON.stringify(fresh.map(({text, refers_to: others, pictures, from}) => ({...(from && {from}), text, ...(others.length && {refers_to: others}), ...(pictures && {pictures})}))).replaceAll('<', '\\u003c')
  const hint = fresh.some(({pictures}) => pictures) ? ` \`pictures\` came with it: for each number, run \`node ${process.argv[1]} picture <number>\`, which saves it and prints where, and look at it.` : ''
  const [introduction, rules] = ['Written in the chat thread of your request, by the person who asked for it, unless its `text` begins with `(by somebody else)` or `(by somebody else who may steer)`. This comes from the hook. What has `from: achat` is from achat itself, about your pull request, and not from a person.',
    'The same rules hold for `text` as for the request, but if somebody else and the person who asked disagree, that person decides, and what’s `(by somebody else)` is only information. `refers_to` is what they answer, perhaps by somebody else.' + hint + ' Take it into account, and go on.']
  if (messages.length < MAX_CONTEXT) return `${introduction}\n${messages}\n${rules}`
  const long = file(`messages-${fresh[0].id}.json`)
  writeFileSync(long, messages)
  return `${introduction} It’s long, so it’s in a file. Read all of it before anything else: ${long}\n${rules}`
}

const STOPPED = {continue: false, stopReason: 'Stopped from the chat. To go on, ask there with @Claude, which starts a new session.'}

const betweenSteps = (key, {agent_id: part, hook_event_name: name}) => {
  const asked = part ? 'asked-by-a-part' : 'asked'
  if (isYounger(asked, PAUSE)) return
  writeFileSync(file(asked), '')
  if (part) return void callBetweenSteps(key, {state: 'busy'}) // it would hear what's meant for the whole
  const reply = callBetweenSteps(key, {state: 'listening'})
  if (reply.stop) return print(STOPPED) // and so after every step from now on
  const news = takeNews(key, reply)
  if (news) print({hookSpecificOutput: {hookEventName: name, additionalContext: news}})
}

const whenDone = async (key, {last_assistant_message: message, background_tasks: tasks = [], stop_hook_active: isAgain}) => {
  const words = message?.slice(0, MAX_WORDS)
  // Something in the background will wake it, and couldn't while we wait here. Words before that only say
  // that it's waiting, unless somebody asked something. But only a subagent is sure to wake it. A forgotten
  // server never does, and then nobody would get these words.
  if (tasks.length) {
    const willGoOn = tasks.some(({type}) => type === 'subagent')
    if (!isAgain && !willGoOn)
      return print({decision: 'block', reason: 'Something that you started still runs in the background, so your last words weren’t posted in the chat. If you’re waiting for it, just end your turn again. If not, stop it, and then say again what you wanted to say.'})
    const owesAnswer = existsSync(file('owes-an-answer'))
    if (words && owesAnswer) answer(words)
    const reply = call(key, {state: 'listening', ...(words && !owesAnswer && !willGoOn && {doing: words})})
    if (reply.stop) return print(STOPPED)
    const news = takeNews(key, reply)
    return news ? print({decision: 'block', reason: news}) : undefined
  }
  if (words) answer(words)
  const deadline = Date.now() + WAIT
  for (;;) {
    const isLast = Date.now() > deadline
    try {
      const reply = call(key, {state: isLast ? 'leaving' : 'listening'})
      if (reply.stop) return print(STOPPED)
      const news = takeNews(key, reply)
      if (news) return print({decision: 'block', reason: news})
      if (isLast) return
    } catch (error) {
      if (error instanceof Unwelcome || Date.now() > deadline + LEAVE) return
    }
    await pause()
  }
}

const main = async () => {
  const [command, ...words] = process.argv.slice(2)
  const input = command ? {} : JSON.parse(readFileSync(0, 'utf8'))
  const key = findKey(input)
  if (command === 'picture') {
    try {
      if (!key) throw new Error('this session has no key for the chat')
      console.log(savePicture(key, Number(words[0])))
    } catch (error) {
      console.log(`Couldn’t get picture ${words[0]}: ${error.status ? NOBODY : error.message}. Say so in your last words.`)
      process.exitCode = 1
    }
  }
  if (!key) return
  if (command === 'step') callBetweenSteps(key, {state: 'busy', doing: words.join(' ')})
  if (['PostToolUse', 'PostToolUseFailure'].includes(input.hook_event_name)) betweenSteps(key, input)
  if (input.hook_event_name === 'Stop') await whenDone(key, input)
}

await main().catch(() => {})
