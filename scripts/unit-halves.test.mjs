// @vitest-environment node
import {mkdtempSync, rmSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {expect, it, onTestFinished} from 'vitest'
import {BySize} from '../vitest.config.ts'

it('deals out the test files by their size, each to one machine, in whatever order it finds them', async () => {
  const folder = mkdtempSync(join(tmpdir(), 'achat-halves-'))
  onTestFinished(() => rmSync(folder, {recursive: true}))
  const files = [50, 7, 40, 7, 30, 20, 7].map((size, i) => {
    const moduleId = join(folder, `${i}.test.ts`)
    writeFileSync(moduleId, 'x'.repeat(size))
    return {moduleId}
  })
  const sizesOn = async (index, count, given = files) => (await new BySize({config: {shard: {index, count}}}).shard(given)).map(({moduleId}) => files.findIndex(file => file.moduleId === moduleId))
  for (const given of [files, files.toReversed()]) {
    expect([await sizesOn(1, 2, given), await sizesOn(2, 2, given)]).toEqual([[0, 4, 1, 6], [2, 5, 3]])
    expect([await sizesOn(1, 3, given), await sizesOn(2, 3, given), await sizesOn(3, 3, given)]).toEqual([[0, 5, 6], [2, 1], [4, 3]])
  }
})
