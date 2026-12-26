#!/usr/bin/env node
// Merges an approved pull request from the owner's Mac, and watches it go live:
//   pnpm merge <number> [--dry-run] [--yes]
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

const REPOSITORY = 'Stvad/achat'
const APP = 'https://achat.vlad-ccc.workers.dev'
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

export const merge = async ({number, dryRun = false}, {git, readPull, findRun, startCheck, pushMain, readLive, confirm, wait, say}) => {
  /** Looks until `look` finds something. GitHub may fail to answer now and then. */
  const until = async (minutes, look) => {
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
  const passes = async (commit, what) => {
    if (!(await until(PATIENCE.start, () => findRun('check.yml', commit)))) stop(`GitHub never started to check ${what}.`)
    const {conclusion, url} = await until(PATIENCE.check, async () => {
      const run = await findRun('check.yml', commit)
      return run?.status === 'completed' && run
    }) ?? stop(`The check of ${what} doesn’t end.`)
    if (conclusion !== 'success') stop(`Not merged. The check of ${what} ended with ${conclusion}: ${url}`)
    say(`The check of ${what} passed.`)
  }

  const readOpen = async () => {
    const pull = await readPull()
    if (pull.state !== 'OPEN') stop(`#${number} is ${pull.state.toLowerCase()}.`)
    if (pull.isDraft) stop(`#${number} is a draft.`)
    if (pull.baseRefName !== 'main') stop(`#${number} is for ${oneLine(pull.baseRefName)}, not for main.`)
    return pull
  }
  const newestMain = () => {
    git('fetch', '--quiet', '--no-write-fetch-head', 'origin', '+refs/heads/main:refs/remotes/origin/main')
    return git('rev-parse', 'refs/remotes/origin/main')
  }

  const {headRefOid: head, title, url, author, body} = await readOpen()
  /** A merge of the pull request into `main`, and whether its own check was of just that. It was if the
   *  branch has all of main, because then merging changes nothing. */
  const join = main => {
    let tree
    try {
      tree = git('merge-tree', '--write-tree', '--name-only', '--no-messages', main, head)
    } catch (error) {
      if (error.status !== 1) throw error
      stop(`Not merged. It conflicts with main in:\n${plain(error.stdout).trim().split('\n').slice(1).join('\n')}`)
    }
    return {
      commit: git('commit-tree', tree, '-p', main, '-p', head, '-m', `Merge ${oneLine(title)} (#${number})`),
      isChecked: tree === git('rev-parse', `${head}^{tree}`),
    }
  }

  say(`#${number} ${oneLine(title)}, by ${oneLine(author.login)}\n${url}`)
  const changed = /^## What changed\s*\n([^]*?)(?=\n## |$(?![^]))/m.exec(plain(body))?.[1].trim()
  if (changed) say(`\n${changed}\n`)
  git('fetch', '--quiet', '--no-write-fetch-head', 'origin', `refs/pull/${number}/head`)
  let main = newestMain()
  join(main) // so that a conflict shows before the wait
  if (!dryRun && !(await confirm('Put this on main, which makes it live?'))) stop('Nobody said yes, so nothing was merged.')
  await passes(head, 'the pull request')

  const passesTogether = async commit => {
    const branch = `claude/merge-${number}-${short(commit)}`
    git('push', '--quiet', 'origin', `${commit}:refs/heads/${branch}`)
    try {
      await startCheck(branch)
      say('Main has moved since, so GitHub checks both together. That takes about three minutes.')
      await passes(commit, 'both together')
    } finally {
      git('push', '--quiet', 'origin', `:refs/heads/${branch}`)
    }
  }
  /** The merge that's now on main. */
  const put = async () => {
    for (let round = 0; round < ROUNDS; round++) {
      main = newestMain()
      const {commit, isChecked} = join(main)
      if (dryRun) return say(`${isChecked ? 'It has all of main, so that check is enough.' : 'Main has moved since, so GitHub would check both together.'}\nA dry run ends here. Nothing was pushed.`)
      if (!isChecked) await passesTogether(commit)
      if ((await readOpen()).headRefOid !== head) stop('Not merged. It has new commits that weren’t there when this began.')
      try {
        pushMain(commit)
        return commit
      } catch (error) {
        if (newestMain() === main) stop(`Not merged. GitHub refused it: ${error.message}`)
        say('Main has moved again, so once more.')
      }
    }
    return stop('Not merged. Main keeps moving. Try again later.')
  }
  const commit = await put()
  if (dryRun) return
  say(`Merged as ${short(commit)}. Now it goes live, which takes about four minutes. You can stop this without stopping that.`)

  let deploy
  const live = await until(PATIENCE.deploy, async () => {
    // By what's live, not by this deploy: a newer merge can take its place.
    const version = await readLive()
    if (/^[0-9a-f]{40}$/.test(version)) {
      newestMain()
      const isIn = (() => {
        try {
          git('merge-base', '--is-ancestor', commit, version)
          return true
        } catch {
          return false
        }
      })()
      if (isIn) return version
    }
    deploy = await findRun('deploy.yml', commit)
    if (deploy?.status === 'completed' && ['failure', 'timed_out', 'startup_failure'].includes(deploy.conclusion)) stop(`It is on main, but the deploy failed: ${deploy.url}`)
    return null
  })
  if (!live) stop(`It is on main, but still not live. The deploy: ${deploy?.url ?? 'none was started'}`)
  say(`Live: ${short(live)}${live === commit ? '' : ', which has this and something newer'}.`)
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
  const {values, positionals: [number, ...rest]} = parseArgs({allowPositionals: true, options: {'dry-run': {type: 'boolean'}, yes: {type: 'boolean'}}})
  if (!/^[1-9]\d*$/.test(number) || rest.length) stop('Which one? pnpm merge <number> [--dry-run] [--yes]')
  if (!values['dry-run'] && !existsSync(KEY)) stop('The key to main isn’t on this computer.')
  const stopped = new AbortController()
  process.on('SIGINT', () => stopped.abort())

  const git = gitIn(process.cwd())
  const gh = (...args) => execFileSync('gh', [...args, '--repo', REPOSITORY], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']})
  await merge({number: Number(number), dryRun: values['dry-run']}, {
    git,
    readPull: async () => JSON.parse(gh('pr', 'view', number, '--json', 'title,state,isDraft,baseRefName,headRefOid,url,author,body')),
    findRun: async (workflow, commit) => JSON.parse(gh('run', 'list', '--workflow', workflow, '--commit', commit, '--limit', '1', '--json', 'status,conclusion,url'))[0],
    startCheck: async branch => { gh('workflow', 'run', 'check.yml', '--ref', branch) },
    pushMain: commit => gitIn(process.cwd(), {GIT_SSH_COMMAND: `ssh -F none -i '${KEY}' -o IdentitiesOnly=yes`})('push', '--quiet', `git@github.com:${REPOSITORY}.git`, `${commit}:refs/heads/main`),
    readLive: async () => (await (await fetch(`${APP}/version.txt?${Date.now()}`, {signal: AbortSignal.timeout(20_000)})).text()).trim(),
    confirm: values.yes ? async () => true : askOn(process.stdin, process.stdout),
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
