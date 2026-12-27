// @vitest-environment node
import {expect, it, vi} from 'vitest'
import {connectGitHub, type Pull} from './github'

it('merges no workflow unless the owner’s passkey approved it, whoever asks', async () => {
  const fetched = vi.fn()
  vi.stubGlobal('fetch', fetched)
  const github = connectGitHub({everyday: () => Promise.resolve('a'), forWorkflows: () => Promise.resolve('b')}, 'https://github.example')
  await expect(github.merge({number: 1, title: 'x', sha: 'aaa'} as Pull, {isApproved: false, mayChangeWorkflows: true, counts: () => Promise.resolve(true)})).rejects.toThrow('passkey')
  expect(fetched).not.toHaveBeenCalled()
})
