// @vitest-environment node
import {readdirSync} from 'node:fs'
import {expect, it} from 'vitest'
import {testsIn} from './engine-again.mjs'

it('runs again the engine tests that changed, and nothing for what else did', () => {
  expect(testsIn(['engine-tests/pins.test.ts', 'engine-tests/achat.ts', 'src/chat/pins.test.ts', 'docs/engine-tests/old.test.ts', 'engine-tests/comparing-people.test.ts', ''])).toEqual(['pins.test.ts', 'comparing-people.test.ts'])
  const all = readdirSync('engine-tests').filter(name => name.endsWith('.test.ts'))
  expect(testsIn(all.map(name => `engine-tests/${name}`))).toEqual(all)
})
