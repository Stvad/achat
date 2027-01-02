// The part of GitHub that merges and compares, with real Git, for what depends on the history of a branch.
import {execFileSync} from 'node:child_process'
import {mkdtempSync, rmSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {connectGitHub, type Changes, type Pull} from './github'

const NAMES = {GIT_AUTHOR_NAME: 'a', GIT_AUTHOR_EMAIL: 'a@example.com', GIT_COMMITTER_NAME: 'a', GIT_COMMITTER_EMAIL: 'a@example.com', GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', GIT_TEMPLATE_DIR: ''}
const MAIN = 'refs/heads/main'

export const createRepository = () => {
  const folder = mkdtempSync(join(tmpdir(), 'achat-history-'))
  const git = (args: string[], input = '') => execFileSync('git', args, {cwd: folder, input, encoding: 'utf8', env: {...process.env, ...NAMES}, stdio: 'pipe'}).trimEnd()
  const linesOf = (text: string) => text.split('\n').filter(Boolean)
  let made = 0
  const data = (text: string) => `data ${Buffer.byteLength(text)}\n${text}\n`
  /** A commit after `parents`, with the files of the first, but for these. */
  const commit = (files: Record<string, string>, parents: string[], message = 'A commit') => git(['fast-import', '--quiet', '--force'], [
    'commit refs/heads/made\nmark :1\ncommitter a <a@example.com> ', `${1_800_000_000 + made++} +0000\n`, data(message),
    ...parents.map((parent, i) => `${i ? 'merge' : 'from'} ${parent}\n`),
    ...Object.entries(files).map(([path, text]) => `M 100644 inline ${path}\n${data(text)}`),
    'get-mark :1\n',
  ].join(''))
  /** Null if they conflict. */
  const mergeInto = (into: string, head: string, message: string, parents = [into, head]) => {
    try {
      return git(['commit-tree', git(['merge-tree', '--write-tree', '--no-messages', into, head]), ...parents.flatMap(parent => ['-p', parent])], message)
    } catch {
      return null
    }
  }
  /** What differs, file by file. */
  const between = (from: string, to: string) => linesOf(git(['diff', '--no-renames', '--name-status', from, to])).map(line => {
    const [letter, filename] = line.split('\t')
    const patch = git(['diff', '--no-renames', from, to, '--', filename])
    return {filename, status: {A: 'added', D: 'removed'}[letter] ?? 'modified', patch: patch.slice(patch.indexOf('\n@@') + 1)}
  })

  /** What GitHub's page of a pull request shows: it compares with a commit that both have. */
  const pageOf = (from: string, to: string) => between(git(['merge-base', from, to]), to)

  git(['init', '-q', '--bare'])
  const start = commit({}, [])
  const refs = new Map([[MAIN, start]])
  const answer = (path: string, method: string, body: Record<string, string>): Response => {
    const main = refs.get(MAIN)!
    if (path === 'commits/main') return Response.json({sha: main})
    if (path === 'git/refs') return Response.json({}, refs.set(body.ref, body.sha) && {status: 201})
    if (method === 'DELETE') return new Response(null, {status: refs.delete(path.slice('git/'.length)) ? 204 : 422})
    if (path === 'merges') {
      const into = refs.get(`refs/heads/${body.base}`)!
      const sha = mergeInto(into, body.head, body.commit_message)
      return sha ? Response.json({sha, parents: [{sha: into}, {sha: body.head}]}, {status: 201}) : Response.json({}, {status: 409})
    }
    const [, from, to] = /^compare\/(\w+)\.\.\.(\w+)$/.exec(path) ?? []
    if (from) {
      const [base, more] = [git(['merge-base', from, to]), linesOf(git(['rev-list', `${from}..${to}`]))]
      return Response.json({merge_base_commit: {sha: base}, files: between(base, to), total_commits: more.length, commits: more.map(sha => ({commit: {message: git(['log', '-1', '--format=%B', sha])}}))})
    }
    if (method === 'PUT' && path === 'pulls/1/merge') {
      const sha = mergeInto(main, body.sha, `${body.commit_title}\n\n${body.commit_message}`, body.merge_method === 'squash' ? [main] : undefined)
      return sha ? Response.json({merged: !!refs.set(MAIN, sha)}) : Response.json({}, {status: 405})
    }
    throw new Error(`Not faked: ${method} ${path}`)
  }
  const github = connectGitHub({everyday: () => Promise.resolve('a'), forWorkflows: () => Promise.resolve(null)}, 'https://github.example')
  return {
    start, commit, mergeInto, between, pageOf,
    main: () => refs.get(MAIN)!,
    read: (sha: string, path: string) => git(['show', `${sha}:${path}`]),
    /** The commits that `sha`, or main, has since then. */
    since: (then: string, sha = refs.get(MAIN)) => linesOf(git(['rev-list', `${then}..${sha}`])),
    /** What they say. */
    wordsSince: (then: string) => git(['log', '--format=%B', `${then}..${refs.get(MAIN)}`]),
    fetch: (url: string, {method = 'GET', body}: RequestInit = {}) => Promise.resolve(answer(url.replace(/^.*\/repos\/[^/]+\/[^/]+\//, ''), method, body ? JSON.parse(String(body)) as Record<string, string> : {})),
    changes: async (sha: string) => await github.changes({number: 1, sha}) as Changes,
    /** As with the owner's passkey, after they saw `changes`. */
    approve: (sha: string, {asOne}: Changes, title = 'A change') =>
      github.merge({number: 1, sha, title} as Pull, {isApproved: true, mayChangeWorkflows: false, asOne, counts: () => Promise.resolve(true)}),
    remove: () => rmSync(folder, {recursive: true, force: true}),
  }
}
