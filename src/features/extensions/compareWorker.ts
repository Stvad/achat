import {compare, type Part} from './compare'

export interface Asked {
  before: string
  now: string
}
addEventListener('message', ({data: {before, now}}: MessageEvent<Asked>) => postMessage(compare(before, now) satisfies readonly Part[] | null))
