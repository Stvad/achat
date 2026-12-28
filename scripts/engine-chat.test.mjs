// @vitest-environment node
import {readFileSync} from 'node:fs'
import {expect, it} from 'vitest'
import {ENGINE_BRANCH} from '../worker/claude/settings'
import {describe as sayInChat, partsOf} from '../worker/claude/report'
import {describe} from './engine-offer.mjs'
import {BRANCH} from './engine-update.mjs'

// The workflow writes the pull request, and the Worker says in the chat what's in it.

const before = JSON.parse(readFileSync('engine/upstream.json', 'utf8'))
const part = {from: 'a', to: 'a', paths: [], files: 0, outside: [], loose: [], reaching: [], running: [], stores: [], versions: [], commits: [], patches: []}
const body = more => describe({pins: {before, after: before}, core: part, library: part, packages: [], byHand: null, isBackwards: false, ...more}, {built: true, run: 'https://github.com/Stvad/achat/actions/runs/1', storedLogin: 'passed'})

it('the chat follows the branch that the workflow pushes to', () => expect(ENGINE_BRANCH).toBe(BRANCH))

it.each([
  ['why the owner has to agree', {isBackwards: true}, /^\*\*The owner has to agree before this goes live:\*\*\n\n- Sable’s newest commit doesn’t come after ours/],
  ['that nobody has to', {}, /^\*\*This may go live without asking the owner\*\*/],
])('the chat says %s, and what changed', (_, plan, begins) => {
  const {changed, untested} = partsOf({title: 'x', body: body(plan), branch: BRANCH})
  expect(changed).toMatch(begins)
  expect(changed).toMatch(/\n\nachat’s engine is brought up to date[^\n]*$/)
  expect(untested).toContain('on a phone')
})

it.each(['failed', 'conflict'])('the chat sends nobody to a session that a commit of theirs names (%s)', outcome => {
  const core = {...part, to: 'b', commits: ['1234567 fix: see https://claude.ai/code/session_STRANGER123']}
  const pull = {number: 1, title: 'x', body: body({core}), branch: BRANCH}
  expect(pull.body).toContain('session_STRANGER123')
  const says = sayInChat(pull, null, null, outcome, [])
  expect(says).not.toContain('session')
  expect(says).toContain('Whoever made it has to')
})
