// @vitest-environment node
import {expect, it} from 'vitest'
import {worthSaying} from './tasks.mjs'

it('says of a task that passed only how many tests ran, and what GitHub should show as a warning', () => {
  const output = ['$ vite build', '::warning::assets/engine.wasm.br has 21.00 MiB', 'about ::warning::', '\u001b[2m      Tests \u001b[22m 3 passed (3)', 'built in 2s'].join('\n')
  expect(worthSaying(output)).toEqual(['::warning::assets/engine.wasm.br has 21.00 MiB', '      Tests  3 passed (3)'])
})
