#!/usr/bin/env node
// How the last rounds of all browser tests went (docs/browser-rounds.md). Each that a cloud session does is written into the text of one issue,
// over what was there before. Each deploy looks whether that still goes on, and opens an issue if not:
//   node scripts/rounds.mjs
import {execFileSync} from 'node:child_process'

const ISSUES = 'repos/Stvad/achat/issues'
/** Only who can push may change an issue's text. Anybody can write a comment. */
export const RECORD = 1088
/** Two days of them. */
const KEPT = 24
const HOUR_S = 3600
/** A round is due every two hours and takes one. */
const UNSEEN_HOURS = 6
const DAY_MS = 24 * HOUR_S * 1000
const STOPPED = 'The rounds of all browser tests have stopped'

/** In a cloud session, `gh` can do nothing but `gh api`. */
export const gh = (args, input) => execFileSync('gh', ['api', ...args], {input, encoding: 'utf8', timeout: 15_000, stdio: ['pipe', 'pipe', 'pipe']})

const isRound = one => /^[0-9a-f]{40}$/.test(one?.commit) && !Number.isNaN(Date.parse(one.at)) && typeof one.isWhole === 'boolean' && Array.isArray(one.failed) && one.failed.every(name => /^[\w -]+$/.test(name))
/** The newest first: on which commit, when, whether all of it was through, and what failed, by the names that issues give it. */
export const readRounds = text => {
  try {
    return JSON.parse(/^<!-- rounds: (.*) -->$/m.exec(text)[1]).filter(isRound)
  } catch {
    return []
  }
}

const howItWent = ({isWhole, failed}) => [failed.length ? `failed: ${failed.join(', ')}` : isWhole ? 'all passed' : '', isWhole ? '' : 'it didn’t get through'].filter(Boolean).join('. ')
export const showRounds = rounds => [
  'Each round of all browser tests writes here how it went: [browser-rounds.md](https://github.com/Stvad/achat/blob/main/docs/browser-rounds.md). It’s closed because there’s nothing to do here. A program reads this, so please change nothing.',
  ...rounds.map(round => `- ${round.at.slice(0, 16).replace('T', ', ')} UTC, on ${round.commit}: ${howItWent(round)}`),
  `\n<!-- rounds: ${JSON.stringify(rounds)} -->`,
].join('\n')

export const fetchRounds = (call = gh) => readRounds(call([`${ISSUES}/${RECORD}`, '--jq', '.body']))
export const writeDown = (round, call = gh) => call(['-X', 'PATCH', `${ISSUES}/${RECORD}`, '--silent', '-F', 'body=@-'], showRounds([round, ...fetchRounds(call)].slice(0, KEPT)))

const gitIn = cwd => (...args) => execFileSync('git', args, {cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore']}).trim()
const linesOf = text => text.split('\n').filter(Boolean)
/** One on another branch says nothing of `main`. */
export const isPartOf = (commit, of, cwd) => {
  try {
    gitIn(cwd)('merge-base', '--is-ancestor', commit, of)
    return true
  } catch {
    return false
  }
}

/** What has been on `main` for hours without a round that got through. Before the first one that's written down, since there has been this file. */
export const findUnseen = (rounds, now, cwd = process.cwd()) => {
  const git = gitIn(cwd)
  const last = rounds.find(({isWhole, commit}) => isWhole && isPartOf(commit, 'HEAD', cwd)) ?? null
  const from = last?.commit ?? git('log', '--first-parent', '--diff-filter=A', '-1', '--format=%H', '--', 'scripts/rounds.mjs')
  const merges = linesOf(git('log', '--first-parent', '--format=%ct %h %s', `${from}..HEAD`))
    .map(line => /^(\d+) (.*)$/.exec(line)).filter(([, at]) => now / 1000 - at > UNSEEN_HOURS * HOUR_S).map(([, , merge]) => merge)
  return {last, merges}
}

/** Once, and again each day that it goes on. */
export const sayStopped = ({last, merges}, now, call = gh) => {
  const open = JSON.parse(call([`${ISSUES}?labels=browser%20round&state=open&per_page=100`])).find(({title}) => title === STOPPED)
  if (open && now - Date.parse(open.updated_at) < DAY_MS) return
  const text = [
    `No round of all browser tests got through since something came onto \`main\`, and that’s more than ${UNSEEN_HOURS} hours ago (merges: ${merges.length}). ${last ? `The last one that did was on ${last.commit}, ${last.at.slice(0, 16).replace('T', ', ')} UTC.` : 'None is written down at all.'}`,
    `Most browser tests run only there, so a fault in what’s live may go unnoticed. All that’s known is in #${RECORD}.`,
    'What to do: see whether the scheduled session still starts and what it says at the end. Until it does again, `gh workflow run browser-round.yml` does a round on GitHub’s machines. That one isn’t written down. Close this once a round is.',
  ].join('\n\n')
  call(open ? [`${ISSUES}/${open.number}/comments`, '--silent', '-F', 'body=@-'] : [ISSUES, '--silent', '-f', `title=${STOPPED}`, '-f', 'labels[]=browser round', '-F', 'body=@-'], text)
}

if (import.meta.main) {
  const unseen = findUnseen(fetchRounds(), Date.now())
  console.log(unseen.merges.length ? `No round got through since ${unseen.merges.at(-1).split(' ', 1)[0]}.` : 'The rounds go on.')
  if (unseen.merges.length) sayStopped(unseen, Date.now())
}
