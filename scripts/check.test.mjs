// @vitest-environment node
import {readFileSync} from 'node:fs'
import {expect, it} from 'vitest'

const workflow = readFileSync('.github/workflows/check.yml', 'utf8')
const [, ...jobs] = workflow.slice(workflow.indexOf('\njobs:\n')).split(/^ {2}(?=\w+:$)/m)
const jobCalled = name => jobs.find(job => job.startsWith(`${name}:`))
const listIn = (job, key) => new RegExp(`^ +${key}: \\[(.*)\\]$`, 'm').exec(job)[1].split(', ')

it('leaves nothing out on GitHub', () => {
  expect(jobCalled('rest')).toContain('- run: pnpm check --without test:browser\n')
  const browser = jobCalled('browser')
  expect(browser).toContain('- run: pnpm test:browser ${{ matrix.browser }} --part ${{ matrix.part }}\n')
  expect(listIn(browser, 'browser')).toEqual(['chromium', 'webkit'])
  const parts = listIn(browser, 'part')
  expect(parts).toEqual(parts.map((_, i) => `${i + 1}/${parts.length}`))
})

it('passes on GitHub only if every job did', () => {
  const others = jobs.map(job => job.split(':', 1)[0]).filter(name => name !== 'check')
  const last = jobCalled('check')
  expect(listIn(last, 'needs')).toEqual(others)
  expect(last).toContain('if: always()\n')
  expect(last).toContain(`[ "$RESULTS" = "${others.map(() => 'success').join(' ')}" ]`)
  expect(workflow).not.toContain('continue-on-error')
})
