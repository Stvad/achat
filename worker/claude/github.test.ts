// @vitest-environment node
import {generateKeyPairSync} from 'node:crypto'
import {expect, it, vi} from 'vitest'
import {appTokens} from './app'
import {connectGitHub, type Changes, type Pull} from './github'

it('merges no workflow unless the owner’s passkey approved it, whoever asks', async () => {
  const fetched = vi.fn()
  vi.stubGlobal('fetch', fetched)
  const github = connectGitHub({everyday: () => Promise.resolve('a'), forWorkflows: () => Promise.resolve('b')}, 'https://github.example')
  await expect(github.merge({number: 1, title: 'x', sha: 'aaa'} as Pull, {isApproved: false, mayChangeWorkflows: true, asOne: false, counts: () => Promise.resolve(true)})).rejects.toThrow('passkey')
  expect(fetched).not.toHaveBeenCalled()
})

it('asks only for tokens that open this one repository, whatever they may do there', async () => {
  const asked: unknown[] = []
  vi.stubGlobal('fetch', (_: string, {body}: RequestInit) => {
    asked.push(JSON.parse(String(body)))
    return Promise.resolve(new Response('{"token": "x"}', {status: 201}))
  })
  const key = generateKeyPairSync('rsa', {modulusLength: 1024, publicKeyEncoding: {type: 'spki', format: 'pem'}, privateKeyEncoding: {type: 'pkcs8', format: 'pem'}}).privateKey
  const tokens = appTokens({id: 5, installation: 7, key}, 'https://github.example', 'Somebody/achat')
  await tokens.everyday()
  await tokens.forWorkflows()
  expect(asked).toEqual([
    {repositories: ['achat'], permissions: {contents: 'write', pull_requests: 'read', actions: 'read'}},
    {repositories: ['achat'], permissions: {contents: 'write', pull_requests: 'read', actions: 'read', workflows: 'write'}},
  ])
})

it('follows only what the owner’s account opened, and what GitHub’s own opened from the branch of the engine’s update', async () => {
  const [owner, robot] = [{login: 'Stvad', id: 1}, {login: 'github-actions[bot]', id: 41898282}]
  const users = [owner, robot, {...robot, id: 5}, {...robot, login: 'github-actions'}, {login: 'dependabot[bot]', id: 49699333}, {login: 'stranger', id: 6}, null]
  const [branches, homes, bases] = [['engine-update', 'engine-update-2', 'Engine-Update', 'claude/engine-update', 'main'], ['Stvad/achat', 'stranger/achat', null], ['main', 'engine-update']]
  const github = connectGitHub({everyday: () => Promise.resolve('a'), forWorkflows: () => Promise.resolve('b')}, 'https://github.example')
  const followed: string[] = []
  for (const user of users) for (const ref of branches) for (const home of homes) for (const base of bases) {
    vi.stubGlobal('fetch', () => Promise.resolve(Response.json({number: 1, user, head: {ref, sha: 'a', repo: home && {full_name: home}}, base: {ref: base}})))
    if ((await github.pull(1))!.isOurs) followed.push([user?.login, user?.id, ref, home, base].join(' '))
  }
  expect(followed).toEqual([...branches.map(ref => `Stvad 1 ${ref} Stvad/achat main`), 'github-actions[bot] 41898282 engine-update Stvad/achat main'])
})

it('merges as one commit if GitHub would obey one of them, or doesn’t list them all', async () => {
  const github = connectGitHub({everyday: () => Promise.resolve('a'), forWorkflows: () => Promise.resolve('b')}, 'https://github.example')
  const asOne = async (messages: string[], count = messages.length) => {
    vi.stubGlobal('fetch', () => Promise.resolve(Response.json({sha: 'main', parents: [{sha: 'main'}, {sha: 'aaa'}], files: [], total_commits: count, commits: messages.map(message => ({commit: {message}}))})))
    return (await github.changes({number: 1, sha: 'aaa'}) as Changes).asOne
  }
  for (const words of ['[skip ci]', '[ci skip]', '[no ci]', '[skip actions]', '[actions skip]', '[Skip CI]', 'skip-checks:true', 'skip-checks: true'])
    expect(await asOne(['First', `Dates\n\n${words}\n`, 'Last']), words).toBe(true)
  expect(await asOne(['First'], 251)).toBe(true)
  expect(await asOne(['First', 'Skip CI when it’s (skip ci), not [skip] or [ci]', 'The checks skip it'])).toBe(false)
})
