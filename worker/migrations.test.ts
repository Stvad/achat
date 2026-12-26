// @vitest-environment node
import {readdirSync} from 'node:fs'
import {expect, it} from 'vitest'

// Git sees no conflict between two files with other names, so two pull requests can both bring a 0009.
// Whichever is merged second takes the next number.
it('numbers the migrations one after another, each number once', () => {
  const numbers = readdirSync('worker/migrations').sort().map(name => name.split('_')[0])
  expect(numbers).toEqual(numbers.map((_, index) => String(index + 1).padStart(4, '0')))
})
