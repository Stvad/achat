// @vitest-environment node
import {expect, it} from 'vitest'
import {testsIn} from './engine-again.mjs'

it('runs again the engine tests that changed, and nothing for what else did', () => {
  expect(testsIn(['engine-tests/pins.test.ts', 'engine-tests/achat.ts', 'src/chat/pins.test.ts', 'docs/engine-tests/old.test.ts', 'engine-tests/comparing-people.test.ts', ''])).toEqual(['pins.test.ts', 'comparing-people.test.ts'])
})
