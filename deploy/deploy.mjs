#!/usr/bin/env node
// Decides whether what's on achat's main branch may go live, and tells the group chat what happened.
// Whoever starts this only says where to answer: the approvals are read from the chat, the changes from git.
//   node deploy.mjs decide <clone of achat>   sets the output `sha` if it may, and `thread`
//   node deploy.mjs report <success or not>   says how it went
import {execFileSync} from 'node:child_process'
import {appendFileSync, readFileSync} from 'node:fs'
import {log, main} from './log.mjs'

const RESULT = 'dev.achat.result' // on Claude's message about a change (worker/claude/results.ts)
const QUESTION = 'dev.achat.deploy' // on ours, about everything that would go live
const SHA = /^[0-9a-f]{40}$/
const SHOWN = 20
const LIVE = 'It’s live. Your app takes it the next time you open it.'
const PAGES = 30

const wait = seconds => new Promise(resolve => setTimeout(resolve, seconds * 1000))
const fields = value => (typeof value === 'object' && value !== null ? value : {})

export const connect = ({HOMESERVER, ROOM, MATRIX_TOKEN}) => {
  const call = async (method, path, body) => {
    for (let attempt = 1; ; attempt++) {
      const response = await fetch(`${HOMESERVER}/_matrix/client/v3/rooms/${encodeURIComponent(ROOM)}/${path}`, {
        method, headers: {authorization: `Bearer ${MATRIX_TOKEN}`, 'content-type': 'application/json'}, body: body && JSON.stringify(body), signal: AbortSignal.timeout(20_000),
      })
      if (response.ok) return response.json()
      if (attempt === 4 || (response.status < 500 && response.status !== 429)) throw new Error(`The homeserver answered ${response.status}`)
      await wait(attempt * 5)
    }
  }
  return {
    /** The room's messages and reactions, the newest first. */
    history: async () => {
      const events = []
      const filter = encodeURIComponent(JSON.stringify({types: ['m.room.message', 'm.reaction']}))
      let from = ''
      for (let page = 0; page < PAGES; page++) {
        const {chunk, end} = await call('GET', `messages?dir=b&limit=100&filter=${filter}${from && `&from=${encodeURIComponent(from)}`}`)
        events.push(...chunk)
        if (!end) break
        from = end
      }
      return events
    },
    say: (txn, body, thread, more) => call('PUT', `send/m.room.message/${encodeURIComponent(txn)}`, {
      msgtype: 'm.text', body, 'm.mentions': {}, ...more,
      ...(thread && {'m.relates_to': {rel_type: 'm.thread', event_id: thread, is_falling_back: true, 'm.in_reply_to': {event_id: thread}}}),
    }),
  }
}

const relationOf = event => fields(fields(event?.content)['m.relates_to'])

/** Claude's messages that an admin put a ✅ on. Only those that every app shows as the text they
 *  contain: formatting and later edits would let a message look like something else. */
export const readApprovals = (events, {CLAUDE, ADMINS}) => {
  const admins = ADMINS.split(/[\s,]+/).filter(Boolean)
  const ticked = new Set(events.filter(event => {
    const {rel_type: relation, key} = relationOf(event)
    return event.type === 'm.reaction' && relation === 'm.annotation' && String(key).replace('\uFE0F', '') === '✅' && admins.includes(event.sender)
  }).map(event => relationOf(event).event_id))
  const edited = new Set(events.map(relationOf).filter(({rel_type: relation}) => relation === 'm.replace').map(({event_id: id}) => id))
  const isPlain = ({content, unsigned}) => fields(content).msgtype === 'm.text' && !('format' in content) && !('formatted_body' in content)
    && !('m.replace' in fields(fields(unsigned)['m.relations']))
  return events
    .filter(event => event.type === 'm.room.message' && event.sender === CLAUDE && ticked.has(event.event_id) && !edited.has(event.event_id) && isPlain(event))
    .map(({content}) => content)
}

const question = (changes, from, to) => [
  'More than what was approved here would go live:',
  ...changes.map(({sha, subject}) => `• ${subject} (${sha.slice(0, 7)})`),
  `Whoever made these changes chose their names. All that would go live: https://github.com/Stvad/achat/compare/${from}...${to}`,
  'To go ahead with all of it, an admin puts a ✅ on this message.',
].join('\n')

/** This repository's files, by where achat has the originals. A step added there and not here would
 *  be missing from every deploy. */
export const COPIED = ['.github/workflows/deploy.yml', 'deploy.mjs', 'engine.mjs', 'log.mjs', 'upload.mjs', 'package.json', 'package-lock.json']
const readOwn = () => Object.fromEntries([['wrangler.jsonc', 'wrangler.jsonc'], ...COPIED.map(name => [`deploy/${name}`, name])]
  .map(([original, copy]) => [original, readFileSync(copy, 'utf8')]))

/** What to do about putting `branch` live: `{sha}`, `{say}`, `{ask}`, or `{live}` when it is already. */
export const decide = ({folder, branch, live, approved, own}) => {
  const git = (...args) => execFileSync('git', ['-C', folder, ...args], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 2 ** 28}).trimEnd()
  const to = git('rev-parse', branch)
  if (live === to) return {live}
  // The branch's own line: each commit is a merged change, or something put there directly.
  if (!git('rev-list', '--first-parent', to).split('\n').includes(live)) return {say: 'I can’t put it live: I can’t tell what’s live now, or it isn’t from the main branch. Please deploy by hand once.'}
  if (git('diff', '--name-only', live, to, '--', 'worker/migrations')) return {say: 'I can’t put it live: it changes the database. Please deploy by hand.'}
  const outdated = Object.entries(own).filter(([path, text]) => git('ls-tree', '--name-only', to, '--', path) === '' || git('show', `${to}:${path}`) !== text.trimEnd())
  if (outdated.length) return {say: `I can’t put it live: it changes how deploying works (${outdated.map(([path]) => path).join(', ')}). Please copy that to achat-deploy, then deploy by hand.`}

  /** What each approved commit was compared with when it was described. */
  const bases = new Map(approved.map(message => fields(message[RESULT])).filter(({outcome}) => outcome === 'passed').map(({sha, base}) => [sha, base]))
  /** Whether it's exactly what merging an approved commit gives, and brings in just what was described.
   *  Anyone who can push can make a commit that looks like that merge and contains something else, or
   *  move the main branch to where the description leaves something out. */
  const isApproved = ({sha, parents: [first, second, ...others]}) => {
    if (!second || others.length || !bases.has(second)) return false
    try {
      return git('merge-base', '--all', first, second) === bases.get(second) && git('merge-tree', '--write-tree', first, second) === git('rev-parse', `${sha}^{tree}`)
    } catch {
      return false // it had conflicts, which somebody solved
    }
  }
  const others = git('log', '--first-parent', '--format=%H%x09%P%x09%s', `${live}..${to}`).split('\n').map(line => {
    const [sha, parents, ...subject] = line.split('\t')
    // eslint-disable-next-line no-control-regex
    return {sha, parents: parents.split(' '), subject: subject.join(' ').replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, '').slice(0, 120)}
  }).filter(commit => !isApproved(commit))
  if (!others.length) return {sha: to}
  if (others.length > SHOWN) return {say: `I can’t put it live: it would bring ${others.length} other changes along, too many to list. Please deploy by hand.`}
  const body = question(others, live, to)
  // The text names both ends, so a yes to it covers nothing that came later.
  const agreed = approved.some(message => message.body === body)
  return agreed ? {sha: to} : {ask: body}
}

const liveVersion = async app => {
  const response = await fetch(`${app}/version.txt?${Date.now()}`, {signal: AbortSignal.timeout(20_000)})
  const version = (await response.text()).trim()
  return SHA.test(version) ? version : null
}

const run = async ([command, argument]) => {
  const {env} = process
  const matrix = connect(env)

  if (command === 'report') return argument === 'success' ? matrix.say(`live-${env.GITHUB_RUN_ID}`, LIVE, env.THREAD)
    : matrix.say(`failed-${env.GITHUB_RUN_ID}`, 'Putting it live didn’t work, or not completely. To try again, take your ✅ away and put it on again. '
      + `The owner can see what went wrong: https://github.com/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`, env.THREAD)

  const output = (name, value) => appendFileSync(env.GITHUB_OUTPUT, `${name}=${value}\n`)
  // Before anything can go wrong: what's set in this file wins over anything set through the log.
  output('sha', '')
  output('thread', '')
  const events = await matrix.history()
  const find = id => events.find(event => event.event_id === id)
  const {rel_type: relation, event_id: root} = relationOf(find(relationOf(find(env.APPROVAL)).event_id))
  const thread = relation === 'm.thread' && /^\$[\w+/=.:-]+$/.test(root) ? root : ''
  output('thread', thread)

  const decision = decide({folder: argument, branch: 'HEAD', live: await liveVersion(env.APP), approved: readApprovals(events, env), own: readOwn()})
  log(`Decided: ${Object.keys(decision)[0]}`)
  if (decision.sha) output('sha', decision.sha)
  if (decision.live) await matrix.say(`live-${env.GITHUB_RUN_ID}`, LIVE, thread)
  if (decision.say) await matrix.say(`no-${env.GITHUB_RUN_ID}`, decision.say, thread)
  if (decision.ask) await matrix.say(`ask-${env.GITHUB_RUN_ID}`, decision.ask, thread, {[QUESTION]: true})
}

if (import.meta.main) await main(() => run(process.argv.slice(2)))
