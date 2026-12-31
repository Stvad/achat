#!/usr/bin/env node
// Whether a deploy may skip the checks, because exactly the same code has passed them already: this very
// commit, or the pull request that it came from (docs/decisions/0008-deploying.md). In any doubt it may not.
//   node scripts/already-checked.mjs <commit before the merge> <the merge>
// deploy.yml runs this as it is live, so that no change can speak for itself. And it imports
// nothing of ours, so that whoever reads a change to another file needn't think of this.
import {appendFileSync} from 'node:fs'

const OWNER = 'Stvad'
const REPOSITORY = `${OWNER}/achat`

const APP = process.env.APP_URL ?? 'https://achat.vlad-ccc.workers.dev'
/** What starts the checks and sets their rules. Not the tests and what they use, which come with every feature.
 *  A second run would use the same files, so this is a precaution, against what behaves differently there. */
const DECIDES = /^(\.[^/]+(\/|$)|scripts\/(check|tasks|crowd|browser-test|browser\/(parts|selection)|already-checked)\.mjs$|scripts\/browser\/touched\.json$|(vite|vitest|eslint)\.config\.\w+$|eslint-rules\/|tsconfig[^/]*$|package\.json$|pnpm-[^/]*$)/

const readVersion = async () => (await (await fetch(`${APP}/version.txt`, {signal: AbortSignal.timeout(20_000)})).text()).trim()
const readGitHub = async path => {
  const response = await fetch(`${process.env.GITHUB_API_URL}/repos/${REPOSITORY}/${path}`,
    {headers: {authorization: `Bearer ${process.env.GH_TOKEN}`, accept: 'application/vnd.github+json'}, signal: AbortSignal.timeout(20_000)})
  if (!response.ok) throw new Error(`GitHub answered ${response.status} for ${path}`)
  return response.json()
}

/** Why what checks this commit may not be what checked the code that's live, or null. */
const findChange = async ({merged, read, readLive}) => {
  const live = await readLive()
  if (!/^[0-9a-f]{40}$/.test(live)) return 'it isn’t clear what’s live'
  const {status, files} = await read(`compare/${live}...${merged}`)
  if (status !== 'ahead') return 'it doesn’t have all that’s live'
  if (files.length >= 300) return 'it changes more files than GitHub lists'
  const path = files.flatMap(file => [file.filename, file.previous_filename]).find(name => name && DECIDES.test(name))
  return path ? `${path} may change what the checks say` : null
}

/** Whether all of these passed at the first try, and one of them was for `event`. That none left anything out
 *  is what the last job of check.yml sees to. */
const havePassed = async ({workflow_runs: all, total_count: count}, event, isLive) => {
  const runs = all.filter(({conclusion}) => conclusion !== 'skipped') // as it is for a draft
  if (count !== all.length || !runs.every(run => run.conclusion === 'success' && run.run_attempt === 1)) return false
  for (const run of runs) if (run.event === event && await hasEnough(run, isLive)) return true
  return false
}
/** It may have left out browser tests that nothing touches since some commit (scripts/browser/selection.mjs). What came before that has to be
 *  live: on main alone, it may have failed. */
const hasEnough = async ({display_title: title}, isLive) => {
  const [, all, since] = / · (?:(all)|since ([0-9a-f]{40}))$/.exec(title ?? '') ?? []
  return !!all || (!!since && await isLive(since))
}

/** Why the checks of the commit itself aren't enough, or null. */
const findOwn = async ({merged, read, isLive}) => {
  const checks = await read(`actions/workflows/check.yml/runs?head_sha=${merged}&per_page=100`)
  // Not one for a pull request: that tests what merging the commit would make.
  return await havePassed(checks, 'workflow_dispatch', isLive) ? null : 'it hasn’t itself passed all checks'
}

/** Why those of the pull request that it came from aren't enough, or null. */
const findByPull = async ({before, merged, read, isLive}) => {
  const commit = await read(`git/commits/${merged}`)
  if (commit.parents[0]?.sha !== before) return 'the commit isn’t one step after what was there before'
  const number = /\(#(\d+)\)$/.exec(commit.message.split('\n', 1)[0])?.[1]
  if (!number) return 'the commit names no pull request'
  const pull = await read(`pulls/${number}`)
  if (pull.merge_commit_sha !== merged || pull.base.ref !== 'main' || pull.head.repo?.full_name !== REPOSITORY) return `it isn’t what became of #${number}`

  const {sha: head, ref: branch} = pull.head
  const [{tree}, {status}, events, pulls, checks] = await Promise.all([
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
  if (!checks.workflow_runs.every(run => run.head_branch === branch && run.head_repository?.full_name === REPOSITORY)) return 'some checks weren’t for this pull request'
  if (!await havePassed(checks, 'pull_request', isLive)) return 'not all of its checks passed'
  return null
}

const findReason = async given => {
  const live = await given.readLive()
  const isLive = async commit => ['ahead', 'identical'].includes((await given.read(`compare/${commit}...${live}`)).status)
  const input = {...given, readLive: async () => live, isLive}
  const change = await findChange(input)
  if (change) return change
  const own = await findOwn(input)
  const byPull = own && await findByPull(input)
  return own && byPull && `${own}, and ${byPull}`
}

/** Null if there's no need to. */
export const whyCheckAgain = input => findReason(input).catch(error => `it can’t be told: ${error.message}`)

if (import.meta.main) {
  const reason = await whyCheckAgain({before: process.argv[2], merged: process.argv[3], read: readGitHub, readLive: readVersion})
  console.log(reason ? `Checking again, because ${reason}.` : 'Exactly this code has passed all checks already.')
  if (!reason && process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, 'same=true\n')
}
