import {changesIn, type Piece} from './compare'

export interface Asked {
  before: string
  now: string
}
addEventListener('message', ({data: {before, now}}: MessageEvent<Asked>) => postMessage(changesIn(before, now) satisfies readonly Piece[] | null))
