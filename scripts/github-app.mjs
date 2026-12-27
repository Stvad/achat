// Registers our app on GitHub, for scripts/claude-setup.mjs. GitHub shows a page with everything
// filled in, and hands the key straight to this script, so there's nothing to copy.
import {createPrivateKey, randomBytes} from 'node:crypto'
import {createServer} from 'node:http'
import {signApp} from '../worker/claude/app.ts'

const REPOSITORY = 'Stvad/achat'
const headers = {Accept: 'application/vnd.github+json', 'User-Agent': 'achat', 'X-GitHub-Api-Version': '2022-11-28'}

/** `open` shows a page to the person. Waits until they've agreed there. */
export const registerApp = async ({app, open, web = 'https://github.com', api = 'https://api.github.com'}) => {
  const state = randomBytes(16).toString('hex')
  const server = createServer()
  await new Promise(done => server.listen(0, '127.0.0.1', done))
  const here = `http://127.0.0.1:${server.address().port}`
  const manifest = JSON.stringify({
    name: 'achat-claude', url: `https://github.com/${REPOSITORY}`, public: false, redirect_url: `${here}/registered`,
    hook_attributes: {url: `${app}/claude/github`, active: true}, default_events: ['pull_request', 'workflow_run'],
    default_permissions: {contents: 'write', pull_requests: 'read', actions: 'read', workflows: 'write'},
  }).replaceAll('&', '&amp;').replaceAll('"', '&quot;')
  const code = new Promise(done => server.on('request', (request, response) => {
    const {pathname, searchParams} = new URL(request.url, here)
    const isAnswer = pathname === '/registered' && searchParams.get('state') === state && searchParams.get('code')
    response.writeHead(200, {'content-type': 'text/html; charset=utf-8'}).end(isAnswer ? 'Done. Go back to the terminal.'
      : `<form method="post" action="${web}/settings/apps/new?state=${state}"><input type="hidden" name="manifest" value="${manifest}"><button>Register the app on GitHub</button></form>`)
    if (isAnswer) done(searchParams.get('code'))
  }))
  try {
    await open(here)
    const response = await fetch(`${api}/app-manifests/${encodeURIComponent(await code)}/conversions`, {method: 'POST', headers})
    if (!response.ok) throw new Error(`GitHub answered ${response.status} when asked for the app’s key`)
    const {id, slug, pem, webhook_secret: webhookSecret} = await response.json()
    return {id, slug, webhookSecret, key: createPrivateKey(pem).export({type: 'pkcs8', format: 'pem'})}
  } finally {
    server.close()
    server.closeAllConnections()
  }
}

/** Waits until the person has let the app into the repository, and returns that installation's id. */
export const installApp = async ({id, key, slug, open, web = 'https://github.com', api = 'https://api.github.com'}) => {
  await open(`${web}/apps/${slug}/installations/new`)
  for (;;) {
    const response = await fetch(`${api}/repos/${REPOSITORY}/installation`, {headers: {...headers, Authorization: `Bearer ${await signApp({id, key}, Date.now())}`}}).catch(() => null)
    if (response?.ok) return (await response.json()).id
    if (response?.status === 401) throw new Error('GitHub doesn’t know the app')
    await new Promise(resolve => setTimeout(resolve, 2000))
  }
}
