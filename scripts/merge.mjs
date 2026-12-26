#!/usr/bin/env node
// Merges an approved pull request from the owner's Mac, and watches it go live:
//   pnpm merge <number> [--dry-run] [--yes <the commit that was approved>]
// It waits for the pull request's check. If main has moved since, GitHub checks both together first.
// Nothing here is checked out or run: Git makes the merge inside its own store, and the checks run on
// GitHub. So it doesn't matter what's in the folder it's started from.
import {execFileSync} from 'node:child_process'
import {once} from 'node:events'
import {existsSync} from 'node:fs'
import {homedir} from 'node:os'
import {join} from 'node:path'
import {createInterface} from 'node:readline/promises'
import {setTimeout as sleep} from 'node:timers/promises'
import {parseArgs, stripVTControlCharacters} from 'node:util'
import {APP} from './upload.mjs'

const REPOSITORY = 'Stvad/achat'
/** The only one that GitHub lets onto main (docs/decisions/0009-public-repository.md). */
const KEY = join(homedir(), '.ssh/achat_main')

const LOOK_S = 15
const PATIENCE = {start: 3, check: 25, deploy: 25} // minutes
/** How often main may move while a merge is being checked with it. */
const ROUNDS = 5

class Stop extends Error {}
const stop = why => { throw new Stop(why) }
const short = commit => commit.slice(0, 7)
/** What others wrote, without what a terminal would obey. */
const plain = text => stripVTControlCharacters(text).replace(/[^\P{C}\n]/gu, '')
const oneLine = text => plain(text).replace(/\s+/g, ' ').trim()

/** Git in a folder. Throws with what it said. */
export const gitIn = (cwd, env = {}) => (...args) => {
  try {
    return execFileSync('git', args, {cwd, encoding: 'utf8', env: {...process.env, ...env}, stdio: ['ignore', 'pipe', 'pipe']}).trim()
  } catch (error) {
    throw Object.assign(new Error(`git ${args[0]}: ${error.stderr?.trim() || error.message}`), {status: error.status, stdout: error.stdout})
  }
}

/** Looks until `look` finds something. GitHub may fail to answer now and then. */
const until = async (minutes, wait, look) => {
  let failures = 0
  for (let left = minutes * 60 / LOOK_S; left > 0; left--) {
    try {
      const found = await look()
      if (found) return found
      failures = 0
    } catch (error) {
      if (error instanceof Stop || ++failures === 5) throw error
    }
    await wait(LOOK_S)
  }
  return null
}

const newestMain = git => {
  git('fetch', '--quiet', '--no-write-fetch-head', 'origin', '+refs/heads/main:refs/remotes/origin/main')
  return git('rev-parse', 'refs/remotes/origin/main')
}
const contains = (git, whole, part) => {
  try {
    git('merge-base', '--is-ancestor', part, whole)
    return true
  } catch (error) {
    if (error.status === 1) return false
    throw error
  }
}

/** A merge of `head` into `main`, and whether the check of `head` was of just that. It was if the branch
 *  has all of main, because then merging changes nothing. */
const mergeOnto = (git, main, head, message) => {
  let tree
  try {
    tree = git('merge-tree', '--write-tree', '--name-only', '--no-messages', main, head)
  } catch (error) {
    if (error.status !== 1) throw error
    stop(`Not merged. It conflicts with main in:\n${plain(error.stdout).trim().split('\n').slice(1).join('\n')}`)
  }
  return {commit: git('commit-tree', tree, '-p', main, '-p', head, '-m', message), isChecked: tree === git('rev-parse', `${head}^{tree}`)}
}

const waitForCheck = async (commit, what, {findRun, wait, say}) => {
  if (!(await until(PATIENCE.start, wait, () => findRun('check.yml', commit)))) stop(`Not merged. GitHub never started to check ${what}.`)
  const {conclusion, url} = await until(PATIENCE.check, wait, async () => {
    const run = await findRun('check.yml', commit)
    return run?.status === 'completed' && run
  }) ?? stop(`Not merged. The check of ${what} doesn’t end.`)
  if (conclusion !== 'success') stop(`Not merged. The check of ${what} ended with ${conclusion}: ${url}`)
  say(`The check of ${what} passed.`)
}

/** By what's live, not by the deploy of `commit`: a newer merge can take its place. */
const watch = async (commit, {git, findRun, readLive, wait, say}) => {
  let deploy
  const live = await until(PATIENCE.deploy, wait, async () => {
    const version = await readLive()
    newestMain(git) // which has it, if it's newer
    if (/^[0-9a-f]{40}$/.test(version) && contains(git, version, commit)) return version
    deploy = await findRun('deploy.yml', commit)
    if (deploy?.status === 'completed' && ['failure', 'timed_out', 'startup_failure'].includes(deploy.conclusion)) stop(`It is on main, but the deploy failed: ${deploy.url}`)
    return null
  })
  if (!live) stop(`It is on main, but still not live. The deploy: ${deploy?.url ?? 'none was started'}`)
  say(`Live: ${short(live)}${live === commit ? '' : ', which has this and something newer'}.`)
}

/** Without `approved`, it asks. */
export const merge = async ({number, dryRun = false, approved = null}, tools) => {
  const {git, readPull, startCheck, pushMain, confirm, say} = tools
  const readOpen = async () => {
    const pull = await readPull()
    if (pull.state !== 'OPEN') stop(`#${number} is ${pull.state.toLowerCase()}.`)
    if (pull.isDraft) stop(`#${number} is a draft.`)
    if (pull.baseRefName !== 'main') stop(`#${number} is for ${oneLine(pull.baseRefName)}, not for main.`)
    return pull
  }
  const {headRefOid: head, title, url, author, body} = await readOpen()
  const message = `Merge ${oneLine(title)} (#${number})`
  if (approved !== null && !head.startsWith(approved)) stop(`Not merged. Its newest commit is ${short(head)}, not ${approved}.`)
  git('fetch', '--quiet', '--no-write-fetch-head', 'origin', `refs/pull/${number}/head`)
  const before = newestMain(git)
  const {isChecked: hasAllOfMain} = mergeOnto(git, before, head, message) // and says so at once if it conflicts

  say(`#${number} ${oneLine(title)}, by ${oneLine(author.login)}\n${url}\n`)
  for (const section of plain(body).split(/^## /m).slice(1)) if (/^(What changed|Not tested)\b/.test(section)) say(`${section.trim()}\n`)
  // What was approved may not be the newest any more, and nobody would see it from the words.
  say(plain(git('log', '-1', '--format=Newest commit: %h %s, %cr', head)))
  say(plain(git('diff', '--stat=100', `${before}...${head}`)))
  if (dryRun) return say(`\nIt would wait for the check of ${short(head)}${hasAllOfMain ? '' : ', then have GitHub check it together with the newest main'}, and push the merge to main.\nA dry run ends here. Nothing was pushed.`)
  if (approved === null && !(await confirm(`Put ${short(head)} on main, which makes it live?`))) stop('Nobody said yes, so nothing was merged.')
  await waitForCheck(head, 'the pull request', tools)

  const checkTogether = async commit => {
    const branch = `claude/merge-${number}-${short(commit)}`
    git('push', '--quiet', 'origin', `${commit}:refs/heads/${branch}`)
    try {
      await startCheck(branch)
      say('Main has moved since, so GitHub checks both together. That takes about three minutes.')
      await waitForCheck(commit, 'both together', tools)
    } finally {
      git('push', '--quiet', 'origin', `:refs/heads/${branch}`)
    }
  }
  for (let round = 0; round < ROUNDS; round++) {
    const main = newestMain(git)
    const {commit, isChecked} = mergeOnto(git, main, head, message)
    if (!isChecked) await checkTogether(commit)
    if ((await readOpen()).headRefOid !== head) stop('Not merged. It has new commits that weren’t there when this began.')
    try {
      pushMain(commit)
    } catch (error) {
      // The answer can get lost after GitHub took it.
      const now = (() => {
        try {
          return newestMain(git)
        } catch {
          return stop(`GitHub stopped answering, so I can’t tell whether it’s merged: ${url}`)
        }
      })()
      if (now === main) stop(`Not merged. GitHub refused it: ${error.message}`)
      if (!contains(git, now, commit)) {
        say('Main has moved again, so once more.')
        continue
      }
    }
    say(`Merged as ${short(commit)}. Now it goes live, which takes about four minutes. You can stop this without stopping that.`)
    return watch(commit, tools)
  }
  stop('Not merged. Main keeps moving. Try again later.')
}

/** Asks somebody at a terminal. Anything but a yes is a no. */
export const askOn = (input, output) => async question => {
  if (!input.isTTY) return false
  const terminal = createInterface({input, output})
  const closed = once(terminal, 'close').then(() => '') // by Ctrl-C or Ctrl-D
  const answer = await Promise.race([terminal.question(`${question} [y/N] `), closed])
  terminal.close()
  return /^y(es)?$/i.test(answer.trim())
}

const start = async () => {
  const {values, positionals: [number, ...rest]} = parseArgs({allowPositionals: true, options: {'dry-run': {type: 'boolean'}, yes: {type: 'string'}}})
  if (!/^[1-9]\d*$/.test(number) || rest.length) stop('Which one? pnpm merge <number> [--dry-run] [--yes <commit>]')
  if (values.yes !== undefined && !/^[0-9a-f]{7,40}$/.test(values.yes)) stop('--yes takes the commit that was approved, by at least 7 digits.')
  if (!values['dry-run'] && !existsSync(KEY)) stop('The key to main isn’t on this computer.')
  const stopped = new AbortController()
  process.on('SIGINT', () => stopped.abort())

  const git = gitIn(process.cwd())
  const gh = (...args) => execFileSync('gh', [...args, '--repo', REPOSITORY], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']})
  await merge({number: Number(number), dryRun: values['dry-run'], approved: values.yes}, {
    git,
    readPull: async () => JSON.parse(gh('pr', 'view', number, '--json', 'title,state,isDraft,baseRefName,headRefOid,url,author,body')),
    findRun: async (workflow, commit) => JSON.parse(gh('run', 'list', '--workflow', workflow, '--commit', commit, '--limit', '1', '--json', 'status,conclusion,url'))[0],
    startCheck: async branch => { gh('workflow', 'run', 'check.yml', '--ref', branch) },
    pushMain: commit => gitIn(process.cwd(), {GIT_SSH_COMMAND: `ssh -F none -i '${KEY}' -o IdentitiesOnly=yes`})('push', '--quiet', `git@github.com:${REPOSITORY}.git`, `${commit}:refs/heads/main`),
    readLive: async () => (await (await fetch(`${APP}/version.txt?${Date.now()}`, {signal: AbortSignal.timeout(20_000)})).text()).trim(),
    confirm: askOn(process.stdin, process.stdout),
    wait: seconds => sleep(seconds * 1000, undefined, {signal: stopped.signal}),
    say: console.log,
  })
}

if (import.meta.main) {
  await start().then(() => process.exit(0), error => {
    console.error(error.name === 'AbortError' ? 'Stopped.' : error instanceof Stop ? error.message : error)
    process.exit(1)
  })
}
