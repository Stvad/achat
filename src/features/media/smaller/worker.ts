import {look, shrink, type Looked} from './convert'
import type {Plan} from './plan'

export type Asked = {file: Blob; make?: {plan: Plan; source: Looked}}
export type Told = {kind: 'looked'; found: Looked} | {kind: 'progress'; done: number} | {kind: 'made'; video: Blob} | {kind: 'failed'; why: string}

const tell = (told: Told) => postMessage(told)

addEventListener('message', async ({data: {file, make}}: MessageEvent<Asked>) => {
  try {
    if (!make) return tell({kind: 'looked', found: await look(file)})
    tell({kind: 'made', video: await shrink(file, make.plan, make.source, done => tell({kind: 'progress', done}))})
  } catch (error) {
    tell({kind: 'failed', why: error instanceof Error ? error.message || error.name : String(error)})
  }
})
