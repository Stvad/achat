#!/usr/bin/env node
// Connects Claude's Matrix account to the Worker: `pnpm claude:setup`. docs/asking-claude.md says
// what it needs. It asks for everything here and keeps it only in the file it writes.
import {randomBytes} from 'node:crypto'
import {writeFileSync} from 'node:fs'
import {createInterface} from 'node:readline/promises'
import {Writable} from 'node:stream'
import {APP_ID, parseSettings} from '../worker/claude/settings.ts'

const FILE = '.claude-secrets.json'

export const client = (homeserver, token) => async (method, path, body) => {
  const response = await fetch(`${homeserver}/_matrix/client/v3/${path}`, {
    method, headers: {'content-type': 'application/json', ...(token && {authorization: `Bearer ${token}`})}, body: body && JSON.stringify(body),
  })
  const answer = await response.json().catch(() => ({}))
  return response.ok ? answer : Promise.reject(Object.assign(new Error(`${answer.errcode ?? response.status}: ${answer.error ?? path}`), {status: response.status}))
}

/** Signs Claude in as a device of its own. The token lasts until that device is signed out. */
export const signIn = async (homeserver, user, password) => {
  const {access_token: token, user_id: claude} = await client(homeserver)('POST', 'login', {
    type: 'm.login.password', identifier: {type: 'm.id.user', user}, password, initial_device_display_name: 'achat Worker',
  })
  return {token, claude}
}

/** Joins the room, and has the homeserver push only what Claude needs from there to the Worker at `app`. */
export const connect = async ({homeserver, token, claude, room, app}) => {
  const call = client(homeserver, token)
  const {room_id: roomId} = await call('POST', `join/${encodeURIComponent(room)}`, {})
  const state = type => call('GET', `rooms/${encodeURIComponent(roomId)}/state/${type}`).catch(error => (error.status === 404 ? null : Promise.reject(error)))
  if (await state('m.room.encryption')) throw new Error('That room is encrypted. Encryption can’t be turned off, so make a new room without it.')
  if ((await state('m.room.join_rules'))?.join_rule !== 'invite') throw new Error('Anyone could join that room. Make it invite-only first.')
  await call('PUT', `profile/${encodeURIComponent(claude)}/displayname`, {displayname: 'Claude'})

  const inRoom = {kind: 'event_match', key: 'room_id', pattern: roomId}
  const isType = type => ({kind: 'event_match', key: 'type', pattern: type})
  const rule = (kind, id, conditions) => call('PUT', `pushrules/global/${kind}/${id}`, {actions: ['notify'], conditions})
  // By the words, because clients only put a mention's id in `m.mentions` when it was picked from a list.
  await rule('override', 'dev.achat.ask', [inRoom, isType('m.room.message'), {kind: 'event_match', key: 'content.body', pattern: '@claude'}])
  // Reactions are never pushed otherwise.
  await rule('override', 'dev.achat.approve', [inRoom, isType('m.reaction')])
  for (const id of ['.m.rule.message', '.m.rule.room_one_to_one']) await call('PUT', `pushrules/global/underride/${id}/enabled`, {enabled: false})
  await call('POST', 'pushers/set', {
    kind: 'http', app_id: APP_ID, pushkey: 'achat', app_display_name: 'achat', device_display_name: 'achat Worker', lang: 'en',
    data: {url: `${app}/_matrix/push/v1/notify`, format: 'event_id_only'},
  })
  return roomId
}

const main = async () => {
  let hidden = false
  const output = new Writable({write: (chunk, _encoding, done) => { if (!hidden) process.stdout.write(chunk); done() }})
  const terminal = createInterface({input: process.stdin, output, terminal: true})
  const ask = async (question, fallback = '') => (await terminal.question(`${question}${fallback && ` [${fallback}]`}: `)).trim() || fallback
  const askSecret = async question => {
    process.stdout.write(`${question} (not shown): `)
    hidden = true
    const answer = (await terminal.question('')).trim()
    hidden = false
    process.stdout.write('\n')
    return answer
  }
  const ids = text => text.split(/[\s,]+/).filter(Boolean)

  const app = await ask('Address of achat', 'https://achat.vlad-ccc.workers.dev')
  const homeserver = await ask('Homeserver', 'https://matrix-client.matrix.org')
  const {token, claude} = await signIn(homeserver, await ask('Claude’s Matrix username'), await askSecret('Claude’s password'))
  const room = await connect({homeserver, token, claude, app, room: await ask('Room id, which starts with !')})
  console.log('Claude is in the room, and the homeserver knows where to push.')
  const owner = await ask('Your own Matrix id')
  const admins = ids(await ask('Other people who may approve, if any'))
  const friends = ids(await ask('Friends who may ask later, if any'))
  const settings = JSON.stringify({homeserver, room, claude, owner, admins, friends, dailyLimit: Number(await ask('Requests a day for each person', '10'))})
  parseSettings(settings) // to hear about a mistake now, not from a silent Worker
  const secrets = {
    CLAUDE_SETTINGS: settings,
    CLAUDE_MATRIX_TOKEN: token,
    CLAUDE_TASK_URL: await ask('The scheduled task’s Fire URL'),
    CLAUDE_TASK_TOKEN: await askSecret('The scheduled task’s token'),
    GITHUB_TOKEN: await askSecret('GitHub token'),
    GITHUB_WEBHOOK_SECRET: randomBytes(32).toString('hex'),
  }
  terminal.close()
  writeFileSync(FILE, JSON.stringify(secrets, null, 2), {mode: 0o600})
  console.log(`
Everything is in ${FILE}, which git ignores. Now:
1. Copy GITHUB_WEBHOOK_SECRET from it into the webhook on GitHub.
2. Give the file to Cloudflare:  pnpm exec wrangler secret bulk ${FILE}
3. Delete it.`)
}

if (import.meta.main) await main().catch(error => {
  console.error(error.message)
  process.exit(1)
})
