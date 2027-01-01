// Which machine gets which file, and that the list of those that wait names real ones.
import {globSync, mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {basename, join} from 'node:path'
import {expect, it, onTestFinished} from 'vitest'
import type {TestSpecification, Vitest} from 'vitest/node'
import {Spread, WAITING} from './spread.ts'

it('gives each machine its turn, the largest first, in whatever order it finds them', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'achat-spread-'))
  onTestFinished(() => rmSync(folder, {recursive: true}))
  const files = Object.entries({a: 50, b: 7, c: 40, d: 7, e: 30}).map(([name, size]) => {
    writeFileSync(join(folder, name), 'x'.repeat(size))
    return {moduleId: join(folder, name)} as TestSpecification
  })
  const half = async (index: number, given: TestSpecification[]) => (await new Spread({config: {shard: {index, count: 2}}} as Vitest).shard(given)).map(({moduleId}) => basename(moduleId)).join('')
  for (const given of [files, files.toReversed()]) expect([await half(1, given), await half(2, given)]).toEqual(['aed', 'cb'])
})

it('knows the files that wait by their names', () => {
  const names = globSync('*.test.ts', {cwd: import.meta.dirname}).map(name => basename(name, '.test.ts'))
  expect(WAITING.filter(name => !names.includes(name))).toEqual([])
})
