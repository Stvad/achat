import {look, shrink} from './convert'
import type {Looked, Plan} from './plan'
import {Stuck} from './safari'

/** `gentle` is without the device's video chip, which can be stuck. */
export type Asked = {file: Blob; make?: {plan: Plan; source: Looked; gentle: boolean}} | {stop: true}
export type Told = {kind: 'looked'; found: Looked} | {kind: 'progress'; done: number} | {kind: 'made'; video: Blob} | {kind: 'failed'; why: string; isStuck?: boolean}

const tell = (told: Told) => postMessage(told)
const stopped = new AbortController()

addEventListener('message', async ({data: asked}: MessageEvent<Asked>) => {
  if ('stop' in asked) return stopped.abort()
  const {file, make} = asked
  try {
    if (!make) return tell({kind: 'looked', found: await look(file)})
    tell({kind: 'made', video: await shrink(file, make, stopped.signal, done => tell({kind: 'progress', done}))})
  } catch (error) {
    tell({kind: 'failed', why: error instanceof Error ? error.message || error.name : String(error), isStuck: error instanceof Stuck})
  }
})
