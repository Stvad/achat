#!/usr/bin/env node
// Whether a deploy may skip the checks, because exactly the same code has passed them already, for the
// pull request (docs/decisions/0008-deploying.md). In any doubt it may not.
//   node scripts/already-checked.mjs <commit before the merge> <the merge>
// deploy.yml runs this as it was before the merge, so that no change can speak for itself.
import {appendFileSync} from 'node:fs'
import {canMergeFromChat} from '../worker/claude/touched.ts'

const REPOSITORY = 'Stvad/achat'

const readGitHub = async path => {
  const response = await fetch(`https://api.github.com/repos/${REPOSITORY}/${path}`,
    {headers: {authorization: `Bearer ${process.env.GH_TOKEN}`, accept: 'application/vnd.github+json'}, signal: AbortSignal.timeout(20_000)})
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${path}`)
  return response.json()
}

const findReason = async ({before, merged, read}) => {
  const commit = await read(`git/commits/${merged}`)
  if (commit.parents.length !== 1 || commit.parents[0].sha !== before) return 'the commit isn’t one step after what was there before'
  const number = /\(#(\d+)\)$/.exec(commit.message.split('\n', 1)[0])?.[1]
  if (!number) return 'the commit names no pull request'
  const pull = await read(`pulls/${number}`)
  if (!pull.merged || pull.merge_commit_sha !== merged || pull.base.ref !== 'main' || pull.head.repo?.full_name !== REPOSITORY) return `it isn’t what became of #${number}`

  const head = pull.head.sha
  const [{tree}, {status, files}, events, {workflow_runs: runs}] = await Promise.all([
    read(`git/commits/${head}`),
    read(`compare/${before}...${head}`),
    read(`issues/${number}/events?per_page=100`),
    read(`actions/workflows/check.yml/runs?event=pull_request&head_sha=${head}&per_page=100`),
  ])
  // A run doesn't say which main it tested the branch with. But if the branch had the newest one, then
  // it had every one before, so merging changed nothing: all of them are the same code.
  if (status !== 'ahead') return 'the branch didn’t have the newest main'
  if (tree.sha !== commit.tree.sha) return 'merging changed something'
  if (events.length >= 100 || events.some(({event}) => event === 'base_ref_changed')) return 'its checks may have been for another branch'
  const paths = files.flatMap(file => [file.filename, ...(file.previous_filename ? [file.previous_filename] : [])])
  if (!canMergeFromChat({files: paths.map(path => ({path, removed: 0, isNew: false, lines: null})), complete: files.length < 300})) return 'it changes how checks run'
  // All of them, because another pull request can have the same commit.
  if (!runs.every(run => run.status === 'completed' && run.conclusion === 'success')) return 'not all of its checks passed'
  if (!runs.some(run => run.created_at >= pull.created_at)) return 'it hasn’t been checked'
  return null
}

/** Null if there's no need to. */
export const whyCheckAgain = input => findReason(input).catch(error => `it can’t be told: ${error.message}`)

if (import.meta.main) {
  const reason = await whyCheckAgain({before: process.argv[2], merged: process.argv[3], read: readGitHub})
  console.log(reason ? `Checking again, because ${reason}.` : 'Exactly this code has passed all checks already.')
  if (!reason && process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'same=true\n')
}
