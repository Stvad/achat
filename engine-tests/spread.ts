// Which test files run on which machine, also those of the unit tests (vitest.config.ts), and in which order the engine tests do.
import {statSync} from 'node:fs'
import {basename} from 'node:path'
import {BaseSequencer, type TestSpecification} from 'vitest/node'

/** With `--shard`, the machines take turns, the largest file first. Vitest goes by a hash of the names, and then one can get nearly all the long ones. */
export class BySize extends BaseSequencer {
  override async shard(files: TestSpecification[]) {
    const {index, count} = this.ctx.config.shard!
    return files.map(file => ({file, size: statSync(file.moduleId).size}))
      .sort((a, b) => b.size - a.size || (a.file.moduleId < b.file.moduleId ? -1 : 1))
      .filter((_, i) => i % count === index - 1).map(({file}) => file)
  }
}

/** They take long for how little is in them, because achat or the server waits. By size they'd begin last, and a machine would end with one of them alone. */
export const WAITING = ['crossing', 'lateKey', 'nobody', 'reading', 'readingFarBack', 'searching', 'startedTwice', 'unanswered']
const waits = ({moduleId}: TestSpecification) => WAITING.includes(basename(moduleId, '.test.ts'))

export class Spread extends BySize {
  /** Otherwise as Vitest does it: by how long they took here before, or by size. */
  override async sort(files: TestSpecification[]) { return (await super.sort(files)).sort((a, b) => Number(waits(b)) - Number(waits(a))) }
}
