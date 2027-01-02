import {globSync} from 'node:fs'
import {basename} from 'node:path'
import {expect, it} from 'vitest'
import {WAITING} from './spread.ts'

it('knows the files that wait by their names', () => {
  const names = globSync('*.test.ts', {cwd: import.meta.dirname}).map(name => basename(name, '.test.ts'))
  expect(WAITING.filter(name => !names.includes(name))).toEqual([])
})
