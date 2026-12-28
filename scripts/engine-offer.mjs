#!/usr/bin/env node
// Makes the pull request for what engine-update.mjs found, for .github/workflows/engine-update.yml. It never merges.
// The bundle was made by a job that ran others' code. So this runs none of it, and takes it only if it has the files that it
// should, with the `protocol.ts` that Sable's source and our patches have.
//
//   node scripts/engine-offer.mjs offer <folder with what was built, or none>
//   node scripts/engine-offer.mjs check
import {execFileSync} from 'node:child_process'
import {createHash} from 'node:crypto'
import {appendFileSync, copyFileSync, existsSync, mkdirSync, writeFileSync} from 'node:fs'
import {basename, join} from 'node:path'
import {assetName, inputsHash, LOCAL, LOCK, main, PATCHES, readArchive, readJson, RELEASES, sha256, withOlder} from './engine-bundle.mjs'
import {BRANCH, PLAN, ROBOT, UPSTREAM} from './engine-update.mjs'
import {quote} from './quote.mjs'

// ——— What it says ———

const some = (number, what) => `${number} ${what}${number === 1 ? '' : 's'}`
const several = (all, say, most = 12) => [...all.slice(0, most).map(say), ...(all.length > most ? [`and ${all.length - most} more`] : [])]
const listed = lines => lines.map(line => `- ${line}`).join('\n')
const IS_ABOUT_KEYS = /crypt|key|backup|identit|verif|device|olm|send_queue|recipient/i
const aboutKeys = ({path, text}) => (IS_ABOUT_KEYS.test([basename(path), ...text.matchAll(/^diff --git a\/(.*) b\//gm)].join(' ')) ? ' **It’s about keys, encryption or who a message goes to.**' : '')
const patchesOf = ({core, library}) => [...core.patches, ...library.patches]
const leftOut = plan => patchesOf(plan).find(({outcome}) => outcome === 'left')

/** How the job that tries a stored login ended, from GitHub's word for that and the test's own. Only GitHub's counts for
 *  having passed. Everything else is no better than a failure. */
export const readStoredLogin = (text = '') => {
  const [result, ended] = text.split(' ')
  return result === 'success' ? 'passed' : result === 'failure' && ended === 'failed' ? 'failed' : 'unfinished'
}
const STORED_LOGIN = {
  passed: 'passed, in Chromium and WebKit. A login that the old engine had stored went to the new one, back, and to the new one again.',
  failed: '**failed.** Somebody may not stay signed in, or may lose messages or keys, when their device goes from the old engine to the new one, or back. Or its server or a browser didn’t start.',
  unfinished: '**didn’t run to its end with this very engine**, which counts as failed. To try it again, close this pull request and start the workflow anew. Running only that job again isn’t enough.',
}

/** What there can be many of among the reasons: what's to be said of them, and each. */
const named = plan => {
  const parts = [plan.core, plan.library]
  const all = what => parts.flatMap(part => part[what])
  const patches = which => patchesOf(plan).filter(which).map(({path}) => quote(basename(path)))
  const packages = how => plan.packages.filter(each => each.how === how).map(({name, version, place, from, to}) => `${quote(`${name} ${version}`)} from ${quote(place)}${to ? `, ${quote(from)} to ${quote(to)}` : ''}`)
  const quoted = paths => paths.map(path => quote(path))
  return [
    ['Not all of it was made by the workflow: somebody else’s commits are in here. With them, these differ from `main`', quoted(plan.byHand ?? [])],
    ['Git merged these patches of ours with what changed around them, and they’re about keys, encryption or who a message goes to', patches(patch => patch.outcome === 'merged' && aboutKeys(patch))],
    ['Sable seems to have what these patches of ours do, so they’re gone', patches(({outcome}) => outcome === 'taken')],
    ['A number that says how things are stored changed', all('versions').map(({name, from, to}) => `${quote(name)} from ${quote(from)} to ${quote(to)}`)],
    ['The code that stores things on a device changed', quoted(all('stores'))],
    ['What runs or decides something while it’s built changed', quoted(all('running'))],
    ['Files in Rust changed that aren’t compared here, and that the engine could be made of', quoted(all('loose'))],
    ['These may take in files from outside of what’s compared here', quoted(all('reaching'))],
    ['New packages', packages('new')],
    ['Packages from another place than before', packages('moved')],
    ['Packages that come from a repository, at another commit', packages('commit')],
    ['Packages with the same version and another content', packages('content')],
  ].filter(([, those]) => those.length)
}
/** The group chat quotes the reasons, and cuts them where they get too long. */
const MOST = 3

/** Why the owner has to agree before this goes live. Without a reason, a session that has read it is enough. */
export const reasonsToAsk = (plan, {storedLogin = 'unfinished'} = {}) => [
  storedLogin !== 'passed' && `The test with a stored login ${storedLogin === 'failed' ? 'failed' : 'didn’t run to its end with this very engine'}.`,
  plan.isBackwards && 'Sable’s newest commit doesn’t come after ours. They may have taken something back.',
  ...patchesOf(plan).filter(({outcome}) => outcome === 'conflict')
    .map(patch => `Our patch ${quote(basename(patch.path))} no longer fits, and somebody has to decide how it goes on.${aboutKeys(patch)}`),
  leftOut(plan) && `The workflow left out our patch ${quote(basename(leftOut(plan).path))}${leftOut(plan).isUntried ? ' without trying it, because one before it doesn’t fit.' : '. It no longer fits by a change of field names alone, so somebody has to bring it along by hand.'}`,
  ...named(plan).map(([says, those]) => `${says}: ${several(those, each => each, MOST).join(', ')}.`),
].filter(Boolean)

const CHECKS = '**Checks:**'
export const withChecks = (body, says) => body.replace(new RegExp(`^${CHECKS.replaceAll('*', '\\*')}.*$`, 'm'), () => `${CHECKS} ${says}`)

const web = repository => repository.replace(/\.git$/, '')
const IS_RUST = /\.(?:rs|toml)$/
const sayPart = (title, {from, to, files, commits, paths, outside}, repository, name) => {
  if (from === to) return `**${title}** didn’t change.`
  return `**${title}:** ${some(commits.length, 'commit')}, ${some(files, 'file')} ([on their server](${web(repository)}/compare/${from}..${to}), with all the rest).

\`\`\`bash
git -C .local/engine/update/${name}.git diff --text ${from} ${to} -- ${paths.map(path => `'${path}'`).join(' ')}
git -C .local/engine/update/${name}.git diff --stat=200 ${from} ${to} -- . ${paths.map(path => `':(exclude)${path}'`).join(' ')}
\`\`\`

${listed(several(commits, line => quote(line), 20))}

${outside.length ? `The second command lists ${some(outside.length, 'more file')} that changed outside of what’s compared here. If the engine is made of one of them, this comparison is wrong. In Rust: ${several(outside.filter(path => IS_RUST.test(path)), path => quote(path), 60).join(', ') || 'none'}.` : 'Nothing else changed there.'}`
}

/** `built`: whether there's a bundle; nothing if there was nothing to build. */
export const describe = (plan, {built, run, until, storedLogin = 'unfinished'}) => {
  const {pins: {before, after}, core, library, packages} = plan
  const patches = patchesOf(plan)
  const names = outcome => patches.filter(patch => patch.outcome === outcome).map(({path}) => quote(basename(path)))
  const reasons = reasonsToAsk(plan, {storedLogin})
  const conflict = patches.find(({outcome}) => outcome === 'conflict')
  const missing = built === false ? `The build failed. [Its log](${run}) says where. If it’s only that the generated types don’t match, that run has them as \`types\`: read that patch before you add it to \`engine/patches/\`, because the build made it.`
    : built === undefined && conflict ? `Our patch ${quote(basename(conflict.path))} no longer fits ${conflict.files.length ? `in ${several(conflict.files, path => quote(path)).join(', ')}` : 'there'}. The patches after it weren’t tried, and nothing was built.`
      : built === undefined && leftOut(plan) ? `Our patch ${quote(basename(leftOut(plan).path))} was left out, because it no longer fits by a change of field names alone. Without it a build can’t succeed, so nothing was built.` : null
  const [merged, types] = [names('merged'), names('types')]
  const fields = (those, how) => those.length && `${several(those, name => quote(name)).join(', ')} ${those.length === 1 ? 'is' : 'are'} ${how}`
  return `${missing ? `**Not ready.** ${missing}\n\n` : ''}${reasons.length
    ? `**The owner has to agree before this goes live:**\n\n${listed(reasons)}`
    : `**This may go live without asking the owner**, once every check has passed and a Claude session has read what changed. That holds only while the newest commit in here is the one that the log of [this run](${run}) says it pushed.`}

**Stored login:** ${STORED_LOGIN[storedLogin]}${storedLogin === 'passed' ? '' : ` [The log](${run}) says more.`}

## What changed

achat’s engine is brought up to date with Sable, the project it comes from. achat itself stays as it is. People get it as any other update: the new engine loads while they go on with the one they have.

## Not tested

${{passed: '', failed: 'The test with a stored login was tried, and failed. ', unfinished: 'Whether somebody stays signed in, with all messages and keys, when their device goes from the old engine to the new one, or back. '}[storedLogin]}Nothing was tried on a phone, or with a login that was stored long ago.

## To read before this goes live

${CHECKS} ${missing ? 'not started, because there’s no engine to check.' : 'started, without a result yet.'}

The titles were written by others, and say nothing for sure. Read the changes with the commands, after \`pnpm engine:update\` in a checkout to throw away: what Sable’s server shows as a comparison doesn’t have to be what was built.

${sayPart('Sable, the parts that we use', core, before.repository, 'core')}

${sayPart('matrix-rust-sdk', library, before.library.repository, 'library')}

${named(plan).filter(([, those]) => those.length > MOST).map(([says, those]) => `**${says}:** ${several(those, each => each, 60).join(', ')}.\n\n`).join('')}**Packages with a new version:** ${several(packages.filter(({how}) => how === 'version'), ({name, version}) => quote(`${name} ${version}`), 40).join(', ') || 'none'}. The comparison doesn’t show what’s in a package, whether it’s listed here or above.

**Our patches:** ${[
    merged.length && `Git merged these with what changed around them, without a conflict, so read them again: ${merged.join(', ')}.`,
    types.length && `These fit but for the generated types, which have to be written anew: ${types.join(', ')}.`,
    ...patches.filter(({outcome}) => outcome === 'carried').map(({path, added, removed}) => `In ${quote(basename(path))}, the workflow itself changed which fields Sable’s events have, and nothing else: ${[fields(added, 'new'), fields(removed, 'gone')].filter(Boolean).join(', ')}. Our additions are the same as before.`),
    names('fits').length === patches.length && 'all fit as they were.',
    plan.byHand && 'That’s what the workflow found by itself. Somebody else’s commits may have changed it since.',
  ].filter(Boolean).join(' ') || 'see above.'}

**Tools:** ${[['Rust', before.rust, after.rust], ...Object.keys(after.tools).map(name => [name, before.tools[name]?.version, after.tools[name].version])]
    .filter(([, from, to]) => from !== to).map(([name, from, to]) => `${name} ${from} → ${to}`).join(', ') || 'the same versions'}.

**What’s looked at for the stores:** files that store things or move them to a new format, and constants with VERSION or SCHEMA in their name, in the crates of the engine and in the library. A type that’s stored can also change elsewhere, and this wouldn’t notice it.
${until ? `\nThe engine that’s live now may still open until ${until} while this one loads. If this isn’t merged well before that, give it a new day, or people wait for the download.\n` : ''}
## How it goes on

This is a draft that is made anew when Sable has something new. Marking it as ready keeps it as it is, and starts the checks that a merge needs. To repair something, push a commit to \`${BRANCH}\` that changes only \`engine/\`, and start the workflow “Engine update” by hand: it builds what’s there, and keeps your commit.

[This run](${run})
`
}

// ——— Doing it ———

const run = (command, args, options) => execFileSync(command, args, {encoding: 'utf8', maxBuffer: 1 << 28, ...options}).trim()
const gh = (...args) => run('gh', args)
const api = path => JSON.parse(gh('api', path))
const send = (method, path, body) => run('gh', ['api', '--silent', '--method', method, path, '--input', '-'], {input: JSON.stringify(body)})
const thisRun = () => `https://github.com/${RELEASES}/actions/runs/${process.env.GITHUB_RUN_ID}`

const takeBundle = (archive, types, live) => {
  if (sha256(archive) !== process.env.SHA256) throw new Error('the bundle isn’t the one that was built and tried.')
  if (!types || createHash('sha256').update(readArchive(archive).get('protocol.ts')).digest('hex') !== types) throw new Error('the bundle’s protocol.ts isn’t the one that Sable’s source and our patches have.')
  const hash = inputsHash()
  const tag = `engine-${hash}`
  const releases = api(`repos/${RELEASES}/releases?per_page=100`)
  const digest = releases.find(release => release.tag_name === tag && !release.draft)?.assets.find(({name}) => name === assetName(hash))?.digest
  // One that's published never changes.
  console.log(`engine: ${tag} is ${digest ? 'published already, and stays as it is' : 'new'}`)
  if (digest) return withOlder({hash, sha256: digest.replace('sha256:', '')}, live, Date.now())
  const named = join(LOCAL, 'update', assetName(hash))
  mkdirSync(join(LOCAL, 'update'), {recursive: true})
  copyFileSync(archive, named)
  gh('release', 'create', tag, named, '--repo', RELEASES, '--latest=false', '--title', `Engine ${hash}`, '--notes',
    `Built by ${thisRun()} from Sable at ${readJson(UPSTREAM).commit}, with the patches in engine/patches. AGPL-3.0-or-later; see engine/README.md.`)
  return withOlder({hash, sha256: sha256(named)}, live, Date.now())
}

/** On top of somebody's commits, or else instead of what was offered before. */
const pushBranch = ({offered, byHand}, message) => {
  if (offered) run('git', ['fetch', '--quiet', '--no-tags', 'origin', `refs/heads/${BRANCH}`])
  const base = byHand ? offered : run('git', ['rev-parse', 'HEAD'])
  const index = {env: {...process.env, GIT_INDEX_FILE: `${process.env.RUNNER_TEMP}/offer-index`}}
  run('git', ['read-tree', base], index)
  run('git', ['add', '--all', '--', UPSTREAM, PATCHES, LOCK], index)
  const tree = run('git', ['write-tree'], index)
  if (offered && tree === run('git', ['rev-parse', `${offered}^{tree}`])) return console.log(`engine: ${BRANCH} has all of it already`)
  const identity = Object.fromEntries(['AUTHOR', 'COMMITTER'].flatMap(role => [[`GIT_${role}_NAME`, 'github-actions[bot]'], [`GIT_${role}_EMAIL`, ROBOT]]))
  const commit = run('git', ['commit-tree', tree, '-p', base, '-m', message], {env: {...process.env, ...identity}})
  // Refused if somebody pushed since we looked.
  run('git', ['push', '--quiet', `--force-with-lease=refs/heads/${BRANCH}:${offered ?? ''}`, 'origin', `${commit}:refs/heads/${BRANCH}`])
  console.log(`engine: pushed ${commit} to ${BRANCH}, on top of ${base}`)
}

const findPull = () => api(`repos/${RELEASES}/pulls?state=open&base=main&head=${RELEASES.split('/')[0]}:${BRANCH}`)[0]

/** Somebody's commits stay, but nothing newer is offered as long as they do. So that has to be said: in one comment, or, when
 *  nobody would read that, by failing, which ends up in an issue. */
const keepTheirs = ({pins, newest}, pull) => {
  const says = `With the commits that somebody made here, this is the same engine as the live one. So it updates nothing, and isn’t to be merged.${newest === pins.after.commit ? '' : ` **Sable has a newer version**, \`${newest.slice(0, 10)}\`.`}`
  const mark = 'Nothing newer is offered while these commits are here.'
  const how = `${mark} To go on, close this and delete the branch \`${BRANCH}\`.`
  if (!pull) throw new Error(`the branch ${BRANCH} has somebody’s commits, makes the live engine, and has no open pull request. ${how}`)
  const old = api(`repos/${RELEASES}/issues/${pull.number}/comments?per_page=100`).find(({user, body}) => user.login === 'github-actions[bot]' && body.includes(mark))
  const body = `${says}\n\n${how}`
  if (!old) send('POST', `repos/${RELEASES}/issues/${pull.number}/comments`, {body})
  else if (old.body !== body) send('PATCH', `repos/${RELEASES}/issues/comments/${old.id}`, {body})
  console.log(`engine: #${pull.number} makes the live engine, and stays open because of somebody’s commits. ${mark}`)
}

const offer = folder => {
  const plan = readJson(PLAN)
  const pull = findPull()
  // It was marked while this built.
  if (pull && !pull.draft) return console.log(`engine: #${pull.number} isn’t a draft any more, so it’s left as it is`)
  const built = plan.state === 'build' ? existsSync(join(folder, 'engine.tar.gz')) : undefined
  const live = readJson(LOCK)
  if (plan.state === 'gone' || (built && sha256(join(folder, 'engine.tar.gz')) === live.sha256)) {
    if (plan.byHand) return keepTheirs(plan, pull)
    // What's offered would still have an engine that Sable went back from.
    if (pull) {
      send('POST', `repos/${RELEASES}/issues/${pull.number}/comments`, {body: 'Sable’s newest version makes the same engine as the live one now. So there’s nothing to update, and what’s offered here is out of date. The next update gets a pull request of its own.'})
      send('PATCH', `repos/${RELEASES}/pulls/${pull.number}`, {state: 'closed'})
    }
    return console.log(`engine: Sable’s newest version makes the live engine, so there’s nothing to offer${pull ? `, and #${pull.number} is closed` : ''}`)
  }
  if (built) writeFileSync(LOCK, `${JSON.stringify(takeBundle(join(folder, 'engine.tar.gz'), plan.types, live), null, 2)}\n`)
  // One that was published before stays, and then what was tried isn't what people get, unless both are the same.
  const tried = readStoredLogin(process.env.STORED_LOGIN)
  const storedLogin = tried === 'passed' && readJson(LOCK).sha256 !== process.env.SHA256 ? 'unfinished' : tried
  const body = describe(plan, {built, storedLogin, run: thisRun(), until: readJson(LOCK).older?.[live.hash]})
  const title = `The engine moves to Sable’s version of ${new Date().toLocaleDateString('en-GB', {day: 'numeric', month: 'long', timeZone: 'UTC'})}`
  const push = () => pushBranch(plan, `The engine moves to Sable at ${plan.pins.after.commit.slice(0, 10)}`)
  if (pull) {
    // The text first: if one of them fails, the next run finds the branch as it was, and does both again. The other way
    // round it would find nothing to do, under a text that is about another engine.
    send('PATCH', `repos/${RELEASES}/pulls/${pull.number}`, {title, body})
    push()
  } else {
    push()
    try {
      send('POST', `repos/${RELEASES}/pulls`, {title, body, head: BRANCH, base: 'main', draft: true})
    } catch (error) {
      throw new Error(`the branch ${BRANCH} is there, but its pull request couldn’t be opened. Is “Allow GitHub Actions to create and approve pull requests” on, under Settings → Actions → General? ${error.stderr}`, {cause: error})
    }
  }
  console.log(`engine: ${pull ? `wrote #${pull.number} anew` : 'opened a pull request'}, ${built ? 'with a new engine' : 'without an engine'}`)
  appendFileSync(process.env.GITHUB_OUTPUT, `built=${built === true}\n`)
}

/** What a run of the checks ended with, in words. The names of its jobs are ours. */
export const sayResult = ({conclusion, html_url: url, head_sha: commit}, jobs) => {
  const about = ` for \`${commit.slice(0, 10)}\``
  if (conclusion === 'success') return `[all passed](${url})${about}.`
  const failed = jobs.filter(job => !['success', 'skipped'].includes(job.conclusion) && job.name !== 'check').map(({name}) => name)
  return `**[failed](${url})**${about}${failed.length ? `: ${failed.join(', ')}` : ''}.`
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms))
/** What the workflow pushes itself starts nothing on GitHub, except when it asks for it like this. */
const check = async () => {
  const pull = findPull()
  gh('workflow', 'run', 'check.yml', '--repo', RELEASES, '--ref', BRANCH)
  const end = Date.now() + 40 * 60_000
  let found
  while (found?.status !== 'completed' && Date.now() < end) {
    if (found !== undefined) await wait(20_000)
    found = api(`repos/${RELEASES}/actions/workflows/check.yml/runs?event=workflow_dispatch&head_sha=${pull.head.sha}&per_page=1`).workflow_runs[0] ?? null
  }
  console.log(`engine: the checks: ${found?.html_url ?? 'no run was found'} ${found?.conclusion ?? 'didn’t end'}`)
  const says = found?.status === 'completed' ? sayResult(found, api(`repos/${RELEASES}/actions/runs/${found.id}/jobs?per_page=100`).jobs) : 'they didn’t end in time.'
  // Once it's ready, other checks count, and the group chat posts it again whenever its text changes.
  const now = findPull()
  if (now?.draft) send('PATCH', `repos/${RELEASES}/pulls/${now.number}`, {body: withChecks(now.body, says)})
  else console.log('engine: it isn’t an open draft any more, so its text stays as it is')
}

if (import.meta.main) await main(() => {
  const [what, folder] = process.argv.slice(2)
  if (what === 'offer' && folder) return offer(folder)
  if (what === 'check') return check()
  throw new Error('say `offer <folder>` or `check`.')
})
