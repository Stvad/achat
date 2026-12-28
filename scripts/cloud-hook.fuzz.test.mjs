// @vitest-environment node
import {spawn} from 'node:child_process'
import {mkdirSync, mkdtempSync, readdirSync, rmSync, utimesSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join, resolve} from 'node:path'
import fc from 'fast-check'
import {expect} from 'vitest'
import {fuzz} from '../src/fuzz.testing.ts'

// Reviewers begin, hand in, end and are stopped in any order, between Claude's own commands. A wait ends early if all
// that Claude hasn't heard from are done, and only then.

const IDS = ['a1', 'b2', 'c3']
const event = fc.tuple(fc.constantFrom('launch', 'launch', 'handIn', 'handIn', 'end', 'stop', 'command', 'wait'), fc.constantFrom(...IDS))

fuzz('a wait ends early when all reviewers are done that Claude hasn’t heard from, and only then', 25, fc.asyncProperty(fc.array(event, {minLength: 2, maxLength: 9}), async events => {
  const folder = mkdtempSync(join(tmpdir(), 'achat-hook-'))
  const state = join(folder, 'state')
  mkdirSync(state)
  writeFileSync(join(state, 'key'), 'a'.repeat(64))
  // Nobody answers there, which mustn't matter.
  const run = (args, input = {}) => new Promise(done => {
    const child = spawn('node', [resolve('scripts/cloud-hook.mjs'), ...args], {env: {...process.env, ACHAT_URL: 'http://127.0.0.1:1', ACHAT_STATE: state, ACHAT_PAUSE_MS: '10'}})
    let said = ''
    child.stdout.on('data', text => (said += text))
    child.on('close', () => done(said))
    child.stdin.end(JSON.stringify(input))
  })
  const hook = more => run([], {hook_event_name: 'PostToolUse', ...more})
  /** Those that Claude hasn't heard from, and whether each is done. */
  const open = new Map()
  const began = new Set()
  const hear = () => { for (const [id, isDone] of open) if (isDone) open.delete(id) }
  const finish = id => { if (open.has(id)) open.set(id, true) }
  const wait = async () => {
    for (const name of readdirSync(state).filter(one => one.endsWith('-done'))) utimesSync(join(state, name), 1, 1) // not in the very moment
    const tries = join(folder, 'tries')
    rmSync(tries, {force: true})
    const said = await run(['wait', '60', `[ -e ${tries} ] && echo result; touch ${tries}`])
    expect(said).toMatch(open.size && [...open.values()].every(Boolean) ? /^All reviewers are done/ : /^result$/m)
    await hook({tool_name: 'Bash'}) // that was a command, too
    hear()
  }
  try {
    for (const [act, id] of events) {
      if (act === 'launch') {
        if (began.has(id)) continue // each has an id of its own
        began.add(id)
        await hook({tool_name: 'Agent', tool_response: {status: 'async_launched', agentId: id}})
        hear()
        open.set(id, false)
      } else if (act === 'command') {
        await hook({tool_name: 'Bash'})
        hear()
      } else if (act === 'stop') {
        await hook({tool_name: 'TaskStop', tool_input: {task_id: began.has(id) ? id : 'something else'}})
        finish(id)
        hear()
      } else if (act === 'wait') await wait()
      else if (began.has(id)) {
        await (act === 'handIn' ? hook({tool_name: 'SubagentHandback', agent_id: id}) : run([], {hook_event_name: 'SubagentStop', agent_id: id}))
        finish(id)
      }
    }
    await wait()
  } finally {
    rmSync(folder, {recursive: true, force: true})
  }
}))
