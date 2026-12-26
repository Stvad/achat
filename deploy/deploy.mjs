#!/usr/bin/env node
// Decides whether what's on achat's main branch may go live, and tells the group chat what happened.
// Whoever starts this is not believed: it reads the approvals from the chat and the changes from git.
//   node deploy.mjs decide <clone of achat>   sets the output `sha` if it may
//   node deploy.mjs report <sha>              says whether <sha> is live now
import {execFileSync} from 'node:child_process'
import {appendFileSync, readFileSync} from 'node:fs'

const RESULT = 'dev.achat.result' // on Claude's message about a change (worker/claude/results.ts)
const QUESTION = 'dev.achat.deploy' // on ours, about everything that would go live
const SHA = /^[0-9a-f]{40}$/
const SHOWN = 20

const fields = value => (typeof value === 'object' && value !== null ? value : {})

export const connect = ({HOMESERVER, ROOM, MATRIX_TOKEN}) => {
  const call = async (method, path, body) => {
    const response = await fetch(`${HOMESERVER}/_matrix/client/v3/rooms/${encodeURIComponent(ROOM)}/${path}`, {
      method, headers: {authorization: `Bearer ${MATRIX_TOKEN}`, 'content-type': 'application/json'}, body: body && JSON.stringify(body), signal: AbortSignal.timeout(20_000),
    })
    if (response.status === 404) return null
    if (!response.ok) throw new Error(`The homeserver answered ${response.status}`)
    return response.json()
  }
  return {
    event: id => call('GET', `event/${encodeURIComponent(id)}`),
    say: (txn, body, thread, more) => call('PUT', `send/m.room.message/${encodeURIComponent(txn)}`, {
      msgtype: 'm.text', body, 'm.mentions': {}, ...more,
      ...(thread && {'m.relates_to': {rel_type: 'm.thread', event_id: thread, is_falling_back: true, 'm.in_reply_to': {event_id: thread}}}),
    }),
  }
}

/** Claude's messages that an admin put a ✅ on, for those ids that are such a ✅. */
export const readApprovals = async (matrix, ids, {CLAUDE, ADMINS}) => {
  const admins = ADMINS.split(/[\s,]+/).filter(Boolean)
  const messages = await Promise.all(ids.map(async id => {
    const reaction = fields(await matrix.event(id))
    const {rel_type: relation, event_id: target, key} = fields(fields(reaction.content)['m.relates_to'])
    if (reaction.type !== 'm.reaction' || relation !== 'm.annotation' || String(key).replace('\uFE0F', '') !== '✅') return null
    if (!admins.includes(reaction.sender) || typeof target !== 'string') return null
    const message = fields(await matrix.event(target))
    return message.sender === CLAUDE && message.type === 'm.room.message' ? fields(message.content) : null
  }))
  return messages.filter(message => message !== null)
}

const question = changes => [
  'More than what was approved here would go live:',
  ...changes.slice(0, SHOWN).map(({sha, subject}) => `• ${subject} (${sha.slice(0, 7)})`),
  ...(changes.length > SHOWN ? [`• and ${changes.length - SHOWN} more`] : []),
  'To put all of it live, an admin puts a ✅ on this message.',
].join('\n')

/** What to do about putting `branch` live: `{sha}`, `{say}`, `{ask}` or, with nothing to do, `{}`. */
export const decide = ({folder, branch, live, approved, settings}) => {
  const git = (...args) => execFileSync('git', ['-C', folder, ...args], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trimEnd()
  const to = git('rev-parse', branch)
  if (live === to) return {}
  // The branch's own line: each commit is a merged change, or something put there directly.
  const line = git('rev-list', '--first-parent', to).split('\n')
  const since = line.indexOf(live)
  if (since < 0) return {say: 'I can’t put it live: I can’t tell what’s live now, or it isn’t from the main branch. Please deploy by hand once.'}
  if (git('diff', '--name-only', live, to, '--', 'worker/migrations')) return {say: 'I can’t put it live: it changes the database. Please deploy by hand.'}
  if (git('show', `${to}:wrangler.jsonc`).trim() !== settings.trim()) return {say: 'I can’t put it live: it changes how achat runs on Cloudflare (wrangler.jsonc). Please deploy by hand, and copy that file to achat-deploy.'}

  const shas = new Set(approved.map(message => fields(message[RESULT])).filter(({outcome}) => outcome === 'passed').map(({sha}) => sha))
  /** Whether it's exactly what merging an approved commit gives. Anyone who can push can make a commit
   *  that looks like that merge and contains something else. */
  const isApproved = sha => {
    const [first, second, ...others] = git('show', '--no-patch', '--format=%P', sha).split(' ')
    if (!second || others.length || !shas.has(second)) return false
    try {
      return git('merge-tree', '--write-tree', first, second) === git('rev-parse', `${sha}^{tree}`)
    } catch {
      return false // it had conflicts, which somebody solved
    }
  }
  const others = line.slice(0, since).filter(sha => !isApproved(sha))
    // eslint-disable-next-line no-control-regex
    .map(sha => ({sha, subject: git('show', '--no-patch', '--format=%s', sha).replace(/[\u0000-\u001f\u007f-\u009f\u200e\u200f\u2028-\u202e\u2066-\u2069]/g, '').slice(0, 120)}))
  if (!others.length) return {sha: to}
  const body = question(others)
  // The text too, because the Worker writes with the same account.
  const agreed = approved.some(message => message.body === body && fields(message[QUESTION]).from === live && fields(message[QUESTION]).to === to)
  return agreed ? {sha: to} : {ask: body, from: live, to}
}

const liveVersion = async app => {
  const response = await fetch(`${app}/version.txt?${Date.now()}`, {signal: AbortSignal.timeout(20_000)})
  const version = (await response.text()).trim()
  return SHA.test(version) ? version : null
}

const main = async ([command, argument]) => {
  const {env} = process
  const matrix = connect(env)
  const ids = (env.APPROVALS ?? '').split(/\s+/).filter(id => /^\$[\w+/=.:-]{1,254}$/.test(id)).slice(0, 60)
  const approved = await readApprovals(matrix, ids, env)
  // The first is the one that started this. It says where to answer.
  const [newest] = await readApprovals(matrix, ids.slice(0, 1), env)
  if (!newest) throw new Error('No admin’s ✅ started this')
  const {rel_type: relation, event_id: thread} = fields(newest['m.relates_to'])
  const say = (txn, body, more) => matrix.say(`deploy-${txn}`, body, relation === 'm.thread' ? thread : null, more)

  if (command === 'report') {
    if (await liveVersion(env.APP) === argument) return say(`live-${argument}`, 'It’s live. Your app takes it the next time you open it.')
    return say(`failed-${env.GITHUB_RUN_ID}-${env.GITHUB_RUN_ATTEMPT}`, `Putting it live didn’t work. The owner can see why: https://github.com/${env.GITHUB_REPOSITORY}/actions/runs/${env.GITHUB_RUN_ID}`)
  }
  const decision = decide({folder: argument, branch: 'HEAD', live: await liveVersion(env.APP), approved, settings: readFileSync('wrangler.jsonc', 'utf8')})
  console.log(decision)
  if (decision.sha) appendFileSync(env.GITHUB_OUTPUT, `sha=${decision.sha}\n`)
  if (decision.say) await say(`no-${env.GITHUB_RUN_ID}`, decision.say)
  if (decision.ask) await say(`ask-${decision.from}-${decision.to}`, decision.ask, {[QUESTION]: {from: decision.from, to: decision.to}})
}

if (import.meta.main) await main(process.argv.slice(2))
