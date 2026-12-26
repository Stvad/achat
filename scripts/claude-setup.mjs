#!/usr/bin/env node
// Connects Claude's Matrix account to the Worker: `pnpm claude:setup`. docs/asking-claude.md says
// what it needs. It asks for everything here and hands it to Cloudflare.
import {execFileSync} from 'node:child_process'
import {existsSync, readFileSync, rmSync, writeFileSync} from 'node:fs'
import {APP_ID, parseSettings} from '../worker/claude/settings.ts'
import {installApp, registerApp} from './github-app.mjs'
import {openPrompts, readIds} from './prompts.mjs'

const FILE = '.claude-secrets.json'
const HOMESERVER = 'https://matrix-client.matrix.org'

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
  // What's written in a thread is for the session at work there, with or without @Claude.
  await rule('override', 'dev.achat.thread', [inRoom, isType('m.room.message'), {kind: 'event_match', key: 'content.m\\.relates_to.rel_type', pattern: 'm.thread'}])
  // Reactions are never pushed otherwise.
  await rule('override', 'dev.achat.approve', [inRoom, isType('m.reaction')])
  for (const id of ['.m.rule.message', '.m.rule.room_one_to_one']) await call('PUT', `pushrules/global/underride/${id}/enabled`, {enabled: false})
  await call('POST', 'pushers/set', {
    kind: 'http', app_id: APP_ID, pushkey: 'achat', app_display_name: 'achat', device_display_name: 'achat Worker', lang: 'en',
    data: {url: `${app}/_matrix/push/v1/notify`, format: 'event_id_only'},
  })
  return roomId
}

export const giveToCloudflare = secrets => execFileSync('node_modules/.bin/wrangler', ['secret', 'bulk'], {input: JSON.stringify(secrets), stdio: ['pipe', 'inherit', 'inherit']})

const askPeople = async ({ask}, connection) => {
  const owner = await ask('Your own Matrix id')
  const admins = readIds(await ask('Other people who may approve, if any'))
  console.log('Anyone you invite directly can ask for changes using your scheduled task while they remain in the room.')
  const settings = JSON.stringify({...connection, owner, admins, dailyLimit: Number(await ask('Requests a day for each person', '10')),
    ownerSkipsApproval: await ask('Merge your own plain requests without a ✅? yes or no', 'no') === 'yes'})
  parseSettings(settings) // to hear about a mistake now, not from a silent Worker
  return settings
}

/** `pnpm claude:setup --people` changes only who may ask and approve. */
const changePeople = async prompts => {
  const connection = {homeserver: await prompts.ask('Homeserver', HOMESERVER), room: await prompts.ask('Room id, which starts with !'), claude: await prompts.ask('Claude’s Matrix id')}
  const settings = await askPeople(prompts, connection)
  prompts.close()
  giveToCloudflare({CLAUDE_SETTINGS: settings})
}

const main = async () => {
  const prompts = openPrompts()
  const {ask, askSecret, close} = prompts
  if (process.argv.includes('--people')) return changePeople(prompts)

  const app = await ask('Address of achat', 'https://achat.vlad-ccc.workers.dev')
  const homeserver = await ask('Homeserver', HOMESERVER)
  const {token, claude} = await signIn(homeserver, await ask('Claude’s Matrix username'), await askSecret('Claude’s password'))
  const room = await connect({homeserver, token, claude, app, room: await ask('Room id, which starts with !')})
  console.log('Claude is in the room, and the homeserver knows where to push.')
  const settings = await askPeople(prompts, {homeserver, room, claude})
  const [taskUrl, taskToken] = [await ask('The scheduled task’s Fire URL'), await askSecret('The scheduled task’s token')]

  const show = page => {
    console.log(`Opening ${page}`)
    execFileSync('open', [page])
  }
  // Kept in the file until Cloudflare has everything: GitHub shows the app's key only once.
  if (!existsSync(FILE)) {
    await ask('Next, GitHub asks you to register an app. Press Return')
    writeFileSync(FILE, JSON.stringify(await registerApp({app, open: show})), {mode: 0o600})
  }
  const {webhookSecret, slug, ...registered} = JSON.parse(readFileSync(FILE, 'utf8'))
  await ask('Now let the app into one repository: choose “Only select repositories”, then achat. Press Return')
  const installation = await installApp({...registered, slug, open: show})
  close()
  giveToCloudflare({
    CLAUDE_SETTINGS: settings, CLAUDE_MATRIX_TOKEN: token, CLAUDE_TASK_URL: taskUrl, CLAUDE_TASK_TOKEN: taskToken,
    GITHUB_APP: JSON.stringify({...registered, installation}), GITHUB_WEBHOOK_SECRET: webhookSecret,
  })
  rmSync(FILE)
  console.log(`\nDone. One thing is left: let the app “${slug}” past the rule for the main branch.\nhttps://github.com/Stvad/achat/settings/rules`)
}

if (import.meta.main) await main().catch(error => {
  console.error(error.message)
  if (existsSync(FILE)) console.error(`Run it again to go on with the app that GitHub has registered. Its key is kept in ${FILE}, which git ignores.`)
  process.exit(1)
})
