#!/usr/bin/env node
// Once a week: how long a change takes to be live, how much of that is waiting for a machine, how often a check
// fails by chance, and how the nightly random tests went. All of it goes into one comment that's updated, and
// into an issue only if something got clearly worse (.github/workflows/numbers.yml, decision 16).
//   node scripts/numbers.mjs <issue with the comment> [--dry-run]
// GitHub gives workflows 1000 requests an hour, which the checks need too. So this counts only one week, and
// takes the earlier ones from the comment.
import {execFileSync, spawnSync} from 'node:child_process'
import {appendFileSync} from 'node:fs'

const REPOSITORY = 'Stvad/achat'
const DAY = 24 * 60 * 60_000
const BOT = 'github-actions[bot]'

// ——— What the numbers are ———

export const median = values => {
  if (!values.length) return null
  const sorted = values.toSorted((a, b) => a - b)
  const middle = sorted.length >> 1
  return rounded(sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2)
}
const rounded = number => Math.round(number * 10) / 10
const minutesBetween = (from, to) => (Date.parse(to) - Date.parse(from)) / 60_000

/** How long a run of check.yml or deploy.yml took in all, and how much longer that was than its work: the jobs
 *  that had to follow each other. */
export const timeOf = ({createdAt, jobs}) => {
  const ran = jobs.filter(({name, conclusion}) => conclusion === 'SUCCESS' && name !== 'rounds') // nothing waits for that one
    .map(({name, startedAt, completedAt}) => ({name: name.split(' / ').at(-1), completedAt, took: minutesBetween(startedAt, completedAt)})) // a deploy calls its checks “check / fast 1/3”
  const took = name => ran.find(job => job.name === name)?.took ?? 0
  const sideBySide = ran.filter(({name}) => !['same', 'check', 'build', 'upload'].includes(name)).map(job => job.took)
  const needed = Math.max(took('same') + Math.max(0, ...sideBySide) + took('check'), took('build')) + took('upload')
  const total = Math.max(...ran.map(({completedAt}) => minutesBetween(createdAt, completedAt)))
  return {total, waiting: Math.max(0, total - needed)}
}

/** The Monday on which the newest week began that is over. */
export const lastWeek = now => {
  const today = Math.floor(now.getTime() / DAY) * DAY
  const daysSinceMonday = (new Date(today).getUTCDay() + 6) % 7
  return new Date(today - (daysSinceMonday + 7) * DAY).toISOString().slice(0, 10)
}

const sumUp = times => ({median: median(times.map(({total}) => total)), waiting: median(times.map(({waiting}) => waiting)), count: times.length})
const isOwnCheck = run => run.workflow === 'Check' && run.event === 'pull_request' && run.conclusion === 'SUCCESS'
const isDone = ({conclusion}) => conclusion === 'success' || conclusion === 'failure'

export const countWeek = (week, {pulls, checks, nights}) => {
  const ownChecks = pulls.flatMap(({runs}) => runs.filter(isOwnCheck).slice(0, 1))
  const done = nights.filter(isDone)
  return {
    week,
    checked: sumUp(ownChecks.map(timeOf)),
    live: sumUp(pulls.filter(({deploy}) => deploy).map(({mergedAt, deploy}) => {
      const {total, waiting} = timeOf(deploy)
      const until = Math.max(0, minutesBetween(mergedAt, deploy.createdAt)) // a later merge's deploy can be the one that brings it
      return {total: total + until, waiting: waiting + until}
    })),
    repeated: {passedLater: checks.filter(({passedLater}) => passedLater).length, count: checks.filter(isDone).length},
    nights: {median: median(done.map(({minutes}) => minutes)), found: done.filter(({conclusion}) => conclusion === 'failure').length, count: done.length},
  }
}

/** The first that ended with this commit in it. Not the first that began: one that a newer one overtook puts
 *  nothing live, and passes too. */
export const findDeploy = (deploys, {mergedAt, commit}, hasCommit) => deploys.toSorted((a, b) => Date.parse(a.updated_at) - Date.parse(b.updated_at))
  .find(run => run.run_attempt === 1 && run.conclusion === 'success' && run.updated_at > mergedAt && hasCommit(commit, run.head_sha))

/** Whether each failed and then passed with the same code: the same run again, or one started by hand for the
 *  same commit. Not another one of the same pull request, which is tested with what main is by then. */
export const seeIfPassedLater = (checks, attemptsOf) => {
  const byHand = checks.filter(run => run.event === 'workflow_dispatch')
  const passesAfter = failed => byHand.some(run => run.conclusion === 'success' && run.head_sha === failed.head_sha && run.created_at > failed.created_at)
  return checks.map(run => ({conclusion: run.conclusion, passedLater: run.conclusion === 'success' ? run.run_attempt > 1 && attemptsOf(run).includes('failure')
    : run.conclusion === 'failure' && byHand.includes(run) && passesAfter(run)}))
}

// ——— What got worse ———

const inMinutes = number => `${number} min`
const share = ({passedLater, count}) => passedLater / count
/** What somebody would do something about. `least`: a smaller difference isn't worth it. */
const WATCHED = [
  {what: 'ready until checked', of: week => week.checked.median, enough: week => week.checked.count >= 10, least: 2, say: week => inMinutes(week.checked.median), saySome: inMinutes},
  {what: 'merged until live', of: week => week.live.median, enough: week => week.live.count >= 10, least: 2, say: week => inMinutes(week.live.median), saySome: inMinutes},
  {what: 'checks that failed, and passed when repeated', of: week => share(week.repeated), enough: week => week.repeated.count >= 50, least: 0.05,
    say: ({repeated}) => `${repeated.passedLater} of ${repeated.count}`, saySome: some => `${Math.round(some * 100)}%`},
  {what: 'the nightly random tests', of: week => week.nights.median, enough: week => week.nights.count >= 3, least: 2, say: week => inMinutes(week.nights.median), saySome: inMinutes},
]
const CLEARLY = 1.5

/** The newest week against the usual one of the four before it. */
export const findWorse = weeks => {
  const now = weeks.at(-1)
  return WATCHED.flatMap(({what, of, enough, least, say, saySome}) => {
    const before = weeks.slice(-5, -1).filter(enough).map(of).toSorted((a, b) => a - b)
    if (!enough(now) || before.length < 2) return []
    const usual = (before[(before.length - 1) >> 1] + before[before.length >> 1]) / 2
    return of(now) >= usual * CLEARLY && of(now) - usual >= least ? [{what, now: say(now), before: saySome(usual)}] : []
  })
}

// ——— The comment ———

const START = '<!-- numbers: '
const dayOf = week => new Date(week).toLocaleDateString('en-GB', {day: 'numeric', month: 'short', timeZone: 'UTC'})
const cell = ({median: middle, waiting}) => middle === null ? '–' : `${middle} min (${waiting} waiting)`

export const show = weeks => `${START}${JSON.stringify(weeks)} -->
**How the last weeks went.** Counted by itself every Monday, for the week that has ended. Times are medians.

| Week from | A pull request, ready until checked | A change, merged until live | Checks that failed, and passed when repeated | Nightly random tests |
|---|---|---|---|---|
${weeks.toReversed().map(({week, checked, live, repeated, nights}) => `| ${[dayOf(week), cell(checked), cell(live),
    repeated.count ? `${repeated.passedLater} of ${repeated.count}` : '–',
    nights.count ? `${nights.median} min, found something in ${nights.found} of ${nights.count}` : '–'].join(' | ')} |`).join('\n')}

“Waiting” is what it took longer than the work itself, mostly for lack of a machine. If a number gets clearly worse than in the four weeks before, there's an issue about it. How it's counted: \`scripts/numbers.mjs\`.
`

/** Null if it's another comment. Throws if it's ours and unreadable, or the weeks in it would be lost. */
export const readWeeks = text => {
  if (!text.startsWith(START)) return null
  const weeks = JSON.parse(text.slice(START.length, text.indexOf(' -->\n')))
  if (!Array.isArray(weeks) || !weeks.every(each => /^\d{4}-\d\d-\d\d$/.test(each.week) && WATCHED.every(({enough}) => typeof enough(each) === 'boolean'))) throw new Error('The weeks in the comment can’t be read.')
  return weeks
}

/** Also if the week was counted before: then it's replaced. */
export const addWeek = (weeks, counted) => [...weeks.filter(({week}) => week < counted.week), counted].slice(-12)

// ——— Asking GitHub ———

const gh = (args, input) => execFileSync('gh', args, {input, encoding: 'utf8', maxBuffer: 1 << 28, stdio: ['pipe', 'pipe', 'inherit']})
const api = path => JSON.parse(gh(['api', `repos/${REPOSITORY}/${path}`]))
const JOBS = 'checkSuites(first: 10) {nodes {createdAt conclusion workflowRun {databaseId event workflow {name}} checkRuns(first: 30) {nodes {name conclusion startedAt completedAt}}}}'
const ask = (query, variables = {}) => JSON.parse(gh(['api', 'graphql', '-f', `query=${query}`, ...Object.entries(variables).flatMap(([name, value]) => value ? ['-f', `${name}=${value}`] : [])])).data
const runsOf = ({checkSuites}) => checkSuites.nodes.filter(({workflowRun}) => workflowRun).map(({createdAt, conclusion, workflowRun, checkRuns}) =>
  ({id: workflowRun.databaseId, workflow: workflowRun.workflow.name, event: workflowRun.event, createdAt, conclusion, jobs: checkRuns.nodes}))

const daysOf = week => Array.from({length: 7}, (_, i) => new Date(Date.parse(week) + i * DAY).toISOString().slice(0, 10))

/** All that began in this time, in halves if there are more than the thousand that GitHub lists. */
export const listRuns = (workflow, from, to, more = '', read = api) => {
  const [begin, end] = [from, to].map(time => new Date(time).toISOString().slice(0, 19))
  const path = `actions/workflows/${workflow}/runs?per_page=100&created=${begin}Z..${end}Z${more}`
  const {workflow_runs: runs, total_count: count} = read(`${path}&page=1`)
  if (count >= 1000) {
    const middle = Math.floor((from + to) / 2000) * 1000
    if (middle <= from) throw new Error(`More runs of ${workflow} at ${begin} than GitHub lists.`)
    return [...listRuns(workflow, from, middle, more, read), ...listRuns(workflow, middle + 1000, to, more, read)]
  }
  for (let page = 2; runs.length < count; page++) {
    const {workflow_runs: some} = read(`${path}&page=${page}`)
    if (!some.length) break
    runs.push(...some)
  }
  return runs
}

const listMerged = days => days.flatMap(day => {
  const pulls = []
  for (let after = null; ;) {
    const {search} = ask(`query($q: String!, $after: String) {search(query: $q, type: ISSUE, first: 50, after: $after) {pageInfo {hasNextPage endCursor}
      nodes {... on PullRequest {mergedAt mergeCommit {oid} commits(last: 1) {nodes {commit {${JOBS}}}}}}}}`, {q: `repo:${REPOSITORY} is:pr is:merged base:main merged:${day}`, after})
    pulls.push(...search.nodes)
    if (!search.pageInfo.hasNextPage) return pulls
    after = search.pageInfo.endCursor
  }
})

const withJobs = deploys => {
  const found = []
  for (let i = 0; i < deploys.length; i += 20) {
    const some = deploys.slice(i, i + 20)
    const {repository} = ask(`{repository(owner: "Stvad", name: "achat") {${some.map(({head_sha: sha}, n) => `c${n}: object(oid: "${sha}") {... on Commit {${JOBS}}}`).join('\n')}}}`)
    some.forEach(({id}, n) => found.push(...runsOf(repository[`c${n}`]).filter(run => run.id === id)))
  }
  return found
}

const hasCommit = (commit, head) => {
  const {status} = spawnSync('git', ['merge-base', '--is-ancestor', commit, head])
  if (status !== 0 && status !== 1) throw new Error(`Git can’t tell whether ${head} has ${commit}.`)
  return status === 0
}

const fetchWeek = week => {
  const from = Date.parse(week)
  const to = from + 7 * DAY - 1000
  const checks = listRuns('check.yml', from, to)
  // A repeated one says nothing about time. What was merged on Monday may have been checked the week before.
  const attempts = new Map(checks.map(run => [run.id, run.run_attempt]))
  const isRepeated = ({id}) => (attempts.get(id) ?? api(`actions/runs/${id}`).run_attempt) > 1
  const deploys = listRuns('deploy.yml', from, to + DAY) // a day more, for what's merged on Sunday night
  const pulls = listMerged(daysOf(week)).map(({mergedAt, mergeCommit, commits}) => ({
    mergedAt,
    runs: runsOf(commits.nodes[0].commit).filter(run => isOwnCheck(run) && !isRepeated(run)),
    deployed: findDeploy(deploys, {mergedAt, commit: mergeCommit.oid}, hasCommit),
  }))
  const jobs = new Map(withJobs([...new Set(pulls.flatMap(({deployed}) => deployed ?? []))]).map(run => [run.id, run]))
  return {
    pulls: pulls.map(({deployed, ...pull}) => ({...pull, deploy: deployed && jobs.get(deployed.id)})),
    checks: seeIfPassedLater(checks, ({id, run_attempt: last}) => Array.from({length: last - 1}, (_, i) => api(`actions/runs/${id}/attempts/${i + 1}`).conclusion)),
    nights: listRuns('fuzz-nightly.yml', from, to, '&event=schedule').map(run => ({conclusion: run.conclusion, minutes: minutesBetween(run.run_started_at, run.updated_at)})),
  }
}

/** Only our own: anyone can write one that looks like it. */
export const pickComment = comments => comments.filter(({user, body}) => user?.login === BOT && readWeeks(body)).at(-1)

const findComment = issue => {
  const comments = JSON.parse(gh(['api', '--paginate', '--slurp', `repos/${REPOSITORY}/issues/${issue}/comments?per_page=100`])).flat()
  return pickComment(comments)
}

const sayWorse = (worse, issue) => {
  const body = `In the week that has ended, compared with the usual one of the four before:\n\n${worse.map(({what, now, before}) => `- **${what}**: ${now}, usually ${before}`).join('\n')}\n\nAll weeks are in the comment under #${issue}. This opened by itself (\`scripts/numbers.mjs\`).\n`
  gh(['label', 'create', 'numbers', '--repo', REPOSITORY, '--description', 'Something takes longer or fails more often than it used to', '--force'])
  const open = JSON.parse(gh(['issue', 'list', '--repo', REPOSITORY, '--label', 'numbers', '--state', 'open', '--json', 'number']))[0]
  gh(open ? ['issue', 'comment', String(open.number), '--repo', REPOSITORY, '--body-file', '-']
    : ['issue', 'create', '--repo', REPOSITORY, '--title', 'Something got slower or fails more often', '--label', 'numbers', '--body-file', '-'], body)
}

if (import.meta.main) {
  const [issue, flag] = process.argv.slice(2)
  if (!/^\d+$/.test(issue ?? '')) throw new Error('Which issue has the comment?')
  const week = lastWeek(new Date())
  const comment = findComment(issue)
  const before = comment ? readWeeks(comment.body) : []
  const weeks = addWeek(before, countWeek(week, fetchWeek(week)))
  const text = show(weeks)
  const worse = findWorse(weeks)
  console.log(text, worse)
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, text)
  if (flag !== '--dry-run') {
    // Before the week is saved: if this fails, a repeated run says it, and after that none does.
    if (worse.length && !before.some(each => each.week === week)) sayWorse(worse, issue)
    const input = JSON.stringify({body: text})
    if (comment) gh(['api', '-X', 'PATCH', `repos/${REPOSITORY}/issues/comments/${comment.id}`, '--input', '-'], input)
    else gh(['api', `repos/${REPOSITORY}/issues/${issue}/comments`, '--input', '-'], input)
  }
}
