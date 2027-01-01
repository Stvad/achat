// In which order the files run, and which of them on which machine. Vitest goes by their length, and short ones that wait long would then begin last and end alone.
import {statSync} from 'node:fs'
import {basename} from 'node:path'
import {BaseSequencer, type TestSpecification} from 'vitest/node'

/** Those that take long for how little is in them, because achat or the server waits in them. */
const WAITING = ['crossing', 'lateKey', 'nobody', 'reading', 'readingFarBack', 'searching', 'startedTwice', 'unanswered']
const longestFirst = (files: readonly TestSpecification[]) => {
  const waits = ({moduleId}: TestSpecification) => WAITING.includes(basename(moduleId, '.test.ts'))
  const size = new Map(files.map(file => [file, statSync(file.moduleId).size]))
  return files.toSorted((a, b) => Number(waits(b)) - Number(waits(a)) || size.get(b)! - size.get(a)! || (a.moduleId < b.moduleId ? -1 : 1))
}

export class Spread extends BaseSequencer {
  override async sort(files: TestSpecification[]) { return longestFirst(files) }
  /** Dealt out one by one, so that each gets as many long ones as the others. */
  override async shard(files: TestSpecification[]) {
    const {index, count} = this.ctx.config.shard!
    return longestFirst(files).filter((_, i) => i % count === index - 1)
  }
}
