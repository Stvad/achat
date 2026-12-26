#!/usr/bin/env node
// Whether a deploy may skip the checks, because exactly the same code has passed them already, for the
// pull request (docs/decisions/0008-deploying.md). In any doubt it may not.
//   node scripts/already-checked.mjs <commit before the merge> <the merge>
// deploy.yml runs this as it was before the merge, so that no change can speak for itself. And it imports
// nothing of ours: a ✅ in the chat can merge changes to other files, but not to this one.
import {appendFileSync} from 'node:fs'

const OWNER = 'Stvad'
const REPOSITORY = `${OWNER}/achat`

const readGitHub = async path => {
  const response = await fetch(`${process.env.GITHUB_API_URL}/repos/${REPOSITORY}/${path}`,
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
  if (pull.merge_commit_sha !== merged || pull.base.ref !== 'main' || pull.head.repo?.full_name !== REPOSITORY) return `it isn’t what became of #${number}`

  const {sha: head, ref: branch} = pull.head
  const [{tree}, {status, files}, events, pulls, {workflow_runs: runs, total_count: count}] = await Promise.all([
    read(`git/commits/${head}`),
    read(`compare/${before}...${head}`),
    read(`issues/${number}/events?per_page=100`),
    read(`pulls?state=all&head=${OWNER}:${encodeURIComponent(branch)}&per_page=100`),
    read(`actions/workflows/check.yml/runs?event=pull_request&head_sha=${head}&per_page=100`),
  ])
  // A run doesn't say what it tested the branch with. If that was main, it doesn't matter which: a branch
  // that has the newest has every one before, so merging them changed nothing. So it must have been main,
  // which holds if all runs are of this one pull request, and it was never for another branch.
  if (status !== 'ahead') return 'the branch didn’t have the newest main'
  if (tree.sha !== commit.tree.sha) return 'merging changed something'
  if (events.length >= 100 || events.some(({event}) => /^(base_ref_changed|automatic_base_change_succeeded)$/.test(event)) || pulls.length !== 1) return 'its checks may have been for another branch'
  if (count !== runs.length || !runs.every(run => run.head_branch === branch && run.head_repository?.full_name === REPOSITORY)) return 'some checks weren’t for this pull request'
  if (files.length >= 300 || files.some(file => [file.filename, file.previous_filename].some(path => path?.startsWith('.github/')))) return 'it may change how checks run'
  if (!runs.length || !runs.every(run => run.conclusion === 'success')) return 'not all of its checks passed'
  return null
}

/** Null if there's no need to. */
export const whyCheckAgain = input => findReason(input).catch(error => `it can’t be told: ${error.message}`)

if (import.meta.main) {
  const reason = await whyCheckAgain({before: process.argv[2], merged: process.argv[3], read: readGitHub})
  console.log(reason ? `Checking again, because ${reason}.` : 'Exactly this code has passed all checks already.')
  if (!reason && process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'same=true\n')
}
