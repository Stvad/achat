// @vitest-environment node
import {generateKeyPairSync} from 'node:crypto'
import {expect, it, vi} from 'vitest'
import {appTokens} from './app'
import {connectGitHub, type Pull} from './github'

it('merges no workflow unless the owner’s passkey approved it, whoever asks', async () => {
  const fetched = vi.fn()
  vi.stubGlobal('fetch', fetched)
  const github = connectGitHub({everyday: () => Promise.resolve('a'), forWorkflows: () => Promise.resolve('b')}, 'https://github.example')
  await expect(github.merge({number: 1, title: 'x', sha: 'aaa'} as Pull, {isApproved: false, mayChangeWorkflows: true, counts: () => Promise.resolve(true)})).rejects.toThrow('passkey')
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
