#!/usr/bin/env node
// Collects what the deploy job needs: `pnpm deploy:setup`. docs/asking-claude.md says where to get it.
import {writeFileSync} from 'node:fs'
import {client, signIn} from './claude-setup.mjs'
import {openPrompts, readIds} from './prompts.mjs'

const SECRETS = '.deploy-secrets.env'
const VARIABLES = '.deploy-variables.env'

const main = async () => {
  const {ask, askSecret, close} = openPrompts()
  const APP = await ask('Address of achat', 'https://achat.vlad-ccc.workers.dev')
  const HOMESERVER = await ask('Homeserver', 'https://matrix-client.matrix.org')
  const {token, claude: CLAUDE} = await signIn(HOMESERVER, await ask('Claude’s Matrix username'), await askSecret('Claude’s password'), 'achat deploy job')
  const ROOM = await ask('Room id, which starts with !')
  await client(HOMESERVER, token)('GET', `rooms/${encodeURIComponent(ROOM)}/state/m.room.join_rules`) // fails if Claude isn't in it
  const ADMINS = readIds(await ask('Matrix ids of everyone whose ✅ puts changes live, yours included'))
  if (!ADMINS.length || ADMINS.some(id => !/^@[^:]+:.+$/.test(id))) throw new Error('That needs at least one Matrix id, such as @name:matrix.org')
  const secrets = {MATRIX_TOKEN: token, ACHAT_TOKEN: await askSecret('GitHub token that can read achat'), CLOUDFLARE_API_TOKEN: await askSecret('Cloudflare token')}
  const variables = {APP, HOMESERVER, ROOM, CLAUDE, ADMINS: ADMINS.join(' '), CLOUDFLARE_ACCOUNT_ID: await ask('Cloudflare account id')}
  close()
  const save = (file, values) => writeFileSync(file, Object.entries(values).map(([name, value]) => `${name}='${value}'\n`).join(''), {mode: 0o600})
  save(SECRETS, secrets)
  save(VARIABLES, variables)
  console.log(`
Now give them to the deploy repository:
  gh secret set --repo Stvad/achat-deploy --env-file ${SECRETS}
  gh variable set --repo Stvad/achat-deploy --env-file ${VARIABLES}
Then delete both files. Git ignores them.`)
}

await main().catch(error => {
  console.error(error.message)
  process.exit(1)
})
