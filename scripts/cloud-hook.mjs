#!/usr/bin/env node
// Runs in the cloud session that works on a request, and connects it with its thread in the chat
// (worker/claude/talk.ts). scripts/cloud-setup.sh puts it there, from the main branch, and each session
// replaces it with the newest at its start (worker/claude/task-prompt.md), while hooks may be running.
//
//   as a hook of Claude Code   hands Claude what was written in the thread, between two things it
//                              does. When Claude is done, hands its words to our Worker, which
//                              posts them if somebody asked for the turn, and waits for more.
//   … step "Reading …"         shows in the chat what Claude is doing
//   … answer                   posts what it reads as an answer to somebody there, or as news
//   … show 1-before.png …      has these pictures posted there, unless they are already
//   … wait 240 ["command"]     waits that many seconds, or until the command prints something, somebody
//                              writes in the thread, or all reviewers are done
//   … picture 3                saves a picture from the thread, and prints where it is
//
// Nothing that goes wrong in here may stop the work, so it keeps quiet about it, except when Claude
// waits for what it asked for.
import {execFileSync, spawnSync} from 'node:child_process'
import {randomUUID} from 'node:crypto'
import {existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync} from 'node:fs'
import {basename, join, relative} from 'node:path'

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
const MAX_WORDS = 20_000 // as many as our Worker posts (`MOST_SAID` in shared/workshop.ts)
const MAX_WORDS_SIZE = 48_000 // a bit less than our Worker posts, with its marks (`MOST_BYTES_SAID` in worker/claude/words.ts)
const [MAX_SHOWN, MAX_SHOWN_SIZE] = [4, 3_000_000] // as many and as large as our Worker takes
const MAX_CONTEXT = 9000 // Claude Code cuts off more than 10,000 characters

const file = name => join(folder, name)
const pause = () => new Promise(resolve => setTimeout(resolve, PAUSE))
const print = answer => console.log(JSON.stringify(answer))
const isYounger = (name, ms) => existsSync(file(name)) && Date.now() - statSync(file(name)).mtimeMs < ms

/** How Claude answers somebody. Read from the input, because in quotation marks the shell would run what's between ` `, and up to a line that nobody writes by chance. */
const ANSWER = `node ${process.argv[1]} answer <<'ACHAT_ANSWER_ENDS_HERE'\n…\nACHAT_ANSWER_ENDS_HERE`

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
const unsaid = () => readdirSync(folder).filter(name => name.startsWith('unsaid-')).sort()
/** Has Claude's words posted with the next calls, until one gets through. The id keeps them from being posted twice.
 *  `midway`: they're an answer, and Claude goes on. `asked`: whether we know that somebody asked for the turn that they end.
 *  `goesOn`: they end a turn, but something in the background will wake Claude. */
const answer = (text, {midway, asked, goesOn} = {}) => {
  const id = randomUUID()
  writeFileSync(file(`unsaid-${Date.now()}-${id}`), JSON.stringify({id, text, midway, asked, goes_on: goesOn}))
  rmSync(file('owes-an-answer'), {force: true})
}

/** How a turn begins that nobody started: GitHub's notices about the pull request, and what ends in the background. */
const NOTICES = [/^\s*(<wake\b[^>]*>\s*)?<event\b[^>]*\bsource="github"/, /^\s*<github-webhook-activity\b/, /^\s*<task-notification>/,
  /^\s*(<[\w-]+>\s*)?Notifications are queued for this session \(more may arrive before you read them\)\./]
/** Our Worker posts what ends a turn only if somebody in the thread or achat itself said something before it. Of anybody
 *  else who may have asked, only we can know. */
const wasAskedFor = () => existsSync(file('turn-was-asked-for'))
const noteWhoAsked = ({hook_event_name: name, prompt = ''}) => {
  if (name !== 'UserPromptSubmit') return
  if (!NOTICES.some(notice => notice.test(prompt))) writeFileSync(file('turn-was-asked-for'), '')
  // Also if it only goes on with what somebody asked for. Of any other turn nothing is posted anyway.
  if (wasAskedFor()) rmSync(file('knows-of-withheld'), {force: true})
}
/** Throws `Unwelcome` if the key is no longer good. */
const call = (key, report, seconds = 30) => {
  const [first] = unsaid()
  const said = first && {said: JSON.parse(readFileSync(file(first), 'utf8'))}
  const seen = Math.max(0, ...readdirSync(folder).map(name => Number(/^told-(\d+)$/.exec(name)?.[1] ?? 0)))
  const {status, text} = post('session', {key, seen, ...report, ...said}, seconds)
  if (status !== '200') throw new (status === '401' ? Unwelcome : Error)(status)
  if (first) rmSync(file(first), {force: true})
  const reply = JSON.parse(text)
  // Whichever call it was: Claude hears of it when it next wants to end its turn. Later words that were posted settle it.
  if (reply.withheld) writeFileSync(file('was-withheld'), '')
  else if (first && !said.said.midway) rmSync(file('was-withheld'), {force: true})
  return reply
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

const refuse = why => {
  console.log(why)
  process.exitCode = 1
}

/** What to tell Claude about words that don't fit into a message. Null if they do. */
const tooLong = words => {
  const size = Buffer.byteLength(JSON.stringify(words.replace(/^/gm, '│ ')))
  if (words.length <= MAX_WORDS && size <= MAX_WORDS_SIZE) return null
  return `that has ${words.length} characters and ${size} bytes, and a message can have ${MAX_WORDS} and ${MAX_WORDS_SIZE}. Letters of some alphabets take two or three bytes, and each line some more. Say it in fewer.`
}

const answerNow = key => {
  const words = readFileSync(0, 'utf8').trim()
  if (!words) return refuse(`Nothing was posted. Give it your words like this:\n${ANSWER}`)
  if (tooLong(words)) return refuse(`Nothing was posted: ${tooLong(words)}`)
  answer(words, {midway: true})
  try {
    callBetweenSteps(key, {state: 'busy'})
  } catch {
    // The next call says it too.
  }
  console.log(unsaid().length ? 'It didn’t get through yet. It’s tried again with your next steps, so don’t say it again.' : 'It’s in the thread.')
}

const git = (args, input = '') => execFileSync('git', args, {input, encoding: 'utf8', stdio: ['pipe', 'pipe', 'pipe'], timeout: 60_000}).trim()
/** Puts these pictures on a branch of their own, and nothing else, because everybody can see that. Only those that Claude made itself. What Claude has checked out,
 *  and what it has staged, stays as it is. */
const publish = paths => {
  const branch = git(['branch', '--show-current'])
  if (!/^claude\/ask-[0-9a-f]{12}$/.test(branch)) throw new Error('you aren’t on the branch claude/ask-<request_id>')
  if (!paths.length || paths.length > MAX_SHOWN || new Set(paths.map(path => basename(path))).size < paths.length) throw new Error(`name one to ${MAX_SHOWN} pictures, each with a name of its own`)
  const isIn = (place, path) => !relative(realpathSync(place), realpathSync(path)).startsWith('..')
  const repository = git(['rev-parse', '--show-toplevel'])
  const fromChat = readdirSync(folder).filter(name => name.startsWith('picture-')).map(name => readFileSync(file(name)))
  const entries = paths.map(path => {
    if (!/^[\w.-]+\.png$/.test(basename(path))) throw new Error(`${path} needs a name of letters, digits and dashes that ends in .png`)
    if (isIn(repository, path)) throw new Error(`${path} has to be outside of the repository, or it gets into the pull request`)
    const picture = readFileSync(path)
    if (isIn(folder, path) || fromChat.some(one => one.equals(picture))) throw new Error(`${path} isn’t one that you made yourself`)
    if (!KINDS.png.test(picture.toString('latin1', 0, 12)) || picture.length > MAX_SHOWN_SIZE) throw new Error(`${path} isn’t a PNG of at most 3 MB`)
    return `100644 blob ${git(['hash-object', '-w', '--stdin'], picture)}\t${basename(path)}\n`
  })
  const [there, here] = [`refs/heads/${branch}-screenshots`, 'refs/achat/screenshots']
  let before = []
  try {
    git(['fetch', '--quiet', '--no-write-fetch-head', 'origin', `+${there}:${here}`])
    before = ['-p', git(['rev-parse', here])]
  } catch {
    // The first ones.
  }
  git(['push', '--quiet', 'origin', `${git(['commit-tree', git(['mktree'], entries.join('')), ...before, '-m', 'Screenshots'])}:${there}`])
}
const show = async (key, paths) => {
  try {
    publish(paths)
  } catch (error) {
    return refuse(`Not shown: ${error.stderr?.trim() || error.message}`)
  }
  // GitHub may need a moment.
  for (let tries = 0; tries < 3; tries++) {
    try {
      const {shown} = call(key, {state: 'busy', show: true}, 60)
      if (shown) return console.log(shown === 1 ? 'Posted in the thread: the one that has changed.' : `Posted in the thread: ${shown} pictures.`)
    } catch {
      // Perhaps the next time.
    }
    await pause()
  }
  console.log('Nothing was posted now. What’s in the thread already isn’t posted again, nor anything while the pull request is ready. The rest comes with the result.')
}

/** Subagents that Claude started in the background and hasn't heard from yet. */
const partsAtWork = () => (existsSync(folder) ? readdirSync(folder).filter(name => /^part-\w+$/.test(name)) : [])
/** Notes when one begins and hands in what it found. Claude gets that only between two commands, such as now if this is its own. */
const noteParts = ({agent_id: part, hook_event_name: name, tool_name: tool, tool_input: given, tool_response: response}) => {
  if (part ? name === 'SubagentStop' || tool === 'SubagentHandback' : tool === 'TaskStop') writeFileSync(file(`part-${basename(String(part ?? given?.task_id))}-done`), '')
  if (part) return
  for (const one of partsAtWork()) if (existsSync(file(`${one}-done`))) rmSync(file(one), {force: true})
  if (tool === 'Agent' && response?.status === 'async_launched') writeFileSync(file(`part-${response.agentId}`), '')
}

/** Ends early if `command` succeeds and prints something, if all subagents are done, or if something was written in the thread. That
 *  comes from the hook right after this, and isn't printed here: Claude takes messages only from there. */
const waitFor = async (key, seconds, command) => {
  const deadline = Date.now() + seconds * 1000
  const atMost = most => Math.max(1, Math.min(most, Math.ceil((deadline - Date.now()) / 1000))) // for curl, 0 is for ever
  const parts = partsAtWork()
  let complaint = ''
  for (let isWelcome = !!key; Date.now() < deadline; await pause()) {
    if (command) {
      const {status, stdout, stderr} = spawnSync('bash', ['-c', command], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: atMost(30) * 1000, killSignal: 'SIGKILL'})
      if (status === 0 && stdout.trim()) return console.log(stdout.trim())
      if (status !== null) complaint = stderr.trim() // null if its time was over
    }
    // Not in the very moment: what it found may still be on its way.
    if (parts.length && parts.every(name => existsSync(file(`${name}-done`)) && !isYounger(`${name}-done`, 1000))) return console.log('All reviewers are done, so this ended early. What they found comes now.')
    if (!isWelcome) continue
    try {
      const {stop, follow_ups: followUps} = call(key, {state: 'listening'}, atMost(HURRY_S))
      if (!stop && followUps.every(({id}) => existsSync(file(`told-${id}`)))) continue
      for (const name of ['asked', 'away']) rmSync(file(name), {force: true}) // or the hook may not ask yet
      return console.log('Something was written in the thread, so this ended early. The hook brings it now. After that, wait again if there’s still something to wait for.')
    } catch (error) {
      isWelcome = !(error instanceof Unwelcome)
    }
  }
  // Always something: a copy from before this prints nothing, and at once.
  console.log(`Nothing yet.${complaint && ` The command’s last try said: ${complaint}`}`)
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
  if (followUps.every(({id}) => existsSync(file(`told-${id}`)))) return null
  // What Claude said before it had these, or it would count as said after them.
  while (unsaid().length) call(key, {state: 'busy'}, HURRY_S)
  const fresh = followUps.filter(({id}) => claim(id))
  if (!fresh.length) return null
  rmSync(file('knows-of-withheld'), {force: true}) // what it says next is about these
  const isFromPerson = fresh.some(({from}) => from !== 'achat')
  if (isFromPerson) writeFileSync(file('owes-an-answer'), '')
  try {
    call(key, {state: 'listening'}, HURRY_S) // so that they get their 👀 now
  } catch {
    // The next call says it too.
  }
  const messages = JSON.stringify(fresh.map(({text, refers_to: others, pictures, from}) => ({...(from && {from}), text, ...(others.length && {refers_to: others}), ...(pictures && {pictures})}))).replaceAll('<', '\\u003c')
  const hint = fresh.some(({pictures}) => pictures) ? ` \`pictures\` came with it: for each number, run \`node ${process.argv[1]} picture <number>\`, which saves it and prints where, and look at it.` : ''
  const question = isFromPerson ? ` If there are questions in it, answer them all first, unless your turn ends with the answer anyway:\n${ANSWER}` : ''
  const [introduction, rules] = ['Written in the chat thread of your request, by the person who asked for it, unless its `text` begins with `(by somebody else)` or `(by somebody else who may steer)`. This comes from the hook. What has `from: achat` is from achat itself, about your pull request, and not from a person.',
    'The same rules hold for `text` as for the request, but if somebody else and the person who asked disagree, that person decides, and what’s `(by somebody else)` is only information. `refers_to` is what they answer, perhaps by somebody else.' + hint + ' Take it into account, and go on.' + question]
  if (messages.length < MAX_CONTEXT) return `${introduction}\n${messages}\n${rules}`
  const long = file(`messages-${fresh[0].id}.json`)
  writeFileSync(long, messages)
  return `${introduction} It’s long, so it’s in a file. Read all of it before anything else: ${long}\n${rules}`
}

/** Our Worker posts no last words that the thread has already, in the message about the pull request. Only Claude can tell whether there's more in them. */
const WITHHELD = `Your last words weren’t posted in the chat, because the message about your pull request goes on saying how it is. If there’s something in them that isn’t in that message and that somebody there has to know, such as a gap, what you can’t do, or an answer that you owe, say only that:\n${ANSWER}`
const LEAVE_IT = '\nIf not, just end your turn again. What you say then isn’t posted either.'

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

/** What Claude hears when it wants to end its turn. Null if it may. That its words were withheld it hears once, until there's something new to talk about. */
const whatNext = (key, reply) => {
  const news = takeNews(key, reply) // first, because it can pass on words, too
  const isWithheld = existsSync(file('was-withheld')) && !existsSync(file('knows-of-withheld'))
  rmSync(file('was-withheld'), {force: true})
  if (isWithheld && !news) writeFileSync(file('knows-of-withheld'), '')
  return isWithheld ? news ? `${news}\n\n${WITHHELD}` : WITHHELD + LEAVE_IT : news
}

/** Tries it a few times, for what no later call would say again. */
const persist = async (act, tries) => {
  try {
    return act()
  } catch (error) {
    if (tries <= 1) throw error
  }
  await pause()
  return persist(act, tries - 1)
}

const whenDone = async (key, {last_assistant_message: message, background_tasks: tasks = [], stop_hook_active: isAgain}) => {
  const words = message?.length > MAX_WORDS ? `${message.slice(0, MAX_WORDS - 1)}…` : message
  // Once, so that it can't go on for ever. Cut off, an extension would have no button, and nobody would know why.
  const wasAsked = existsSync(file('was-too-long'))
  rmSync(file('was-too-long'), {force: true}) // here, because not every end of a turn posts words
  const askForLess = () => {
    if (wasAsked || !tooLong(message)) return false
    writeFileSync(file('was-too-long'), '')
    print({decision: 'block', reason: `Your last words weren’t posted in the chat: ${tooLong(message)} They come in place of these, so say all that matters again. If there’s an extension in them, its code has to be whole, up to “// End”.`})
    return true
  }
  // Something in the background will wake it, and couldn't while we wait here. Words before that only say
  // that it's waiting, unless somebody asked something. But only a subagent is sure to wake it. A forgotten
  // server never does, and then nobody would get these words.
  if (tasks.length) {
    const willGoOn = tasks.some(({type}) => type === 'subagent')
    if (!isAgain && !willGoOn)
      return print({decision: 'block', reason: 'Something that you started still runs in the background, so your last words weren’t posted in the chat. If you’re waiting for it, just end your turn again. If not, stop it, and then say again what you wanted to say.'})
    const owesAnswer = existsSync(file('owes-an-answer'))
    if (words && owesAnswer) {
      if (askForLess()) return
      answer(words, {goesOn: true})
      writeFileSync(file('turn-was-asked-for'), '') // and so is what comes of the rest
    }
    const doing = words && !owesAnswer && !willGoOn && {doing: words, asked: wasAskedFor()}
    const reply = await persist(() => call(key, {state: 'listening', ...doing}), doing ? 3 : 1)
    if (reply.stop) return print(STOPPED)
    const next = whatNext(key, reply)
    return next ? print({decision: 'block', reason: next}) : undefined
  }
  if (words) {
    if (askForLess()) return
    answer(words, {asked: wasAskedFor()})
    rmSync(file('turn-was-asked-for'), {force: true})
  }
  const deadline = Date.now() + WAIT
  for (;;) {
    const isLast = Date.now() > deadline
    try {
      const reply = call(key, {state: isLast ? 'leaving' : 'listening'})
      if (reply.stop) return print(STOPPED)
      const next = whatNext(key, reply)
      if (next) return print({decision: 'block', reason: next})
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
      refuse(`Couldn’t get picture ${words[0]}: ${error.status ? NOBODY : error.message}. Say so in your last words.`)
    }
  }
  if (command === 'wait') {
    if (words[0] > 0) return waitFor(key, Number(words[0]), words[1])
    refuse('Say how many seconds to wait at most, and then, in quotation marks, the command whose result you’re waiting for, if there’s one.')
  }
  if (!key) return
  if (command === 'answer') answerNow(key)
  if (command === 'show') await show(key, words)
  if (command === 'step') callBetweenSteps(key, {state: 'busy', doing: words.join(' ')})
  if (!command) noteParts(input)
  noteWhoAsked(input)
  if (['PostToolUse', 'PostToolUseFailure'].includes(input.hook_event_name)) betweenSteps(key, input)
  if (input.hook_event_name === 'Stop') await whenDone(key, input)
}

await main().catch(() => {})
