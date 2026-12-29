import {takeOutLocation} from '@/chat/placeInFile'
import type {Plan, Step} from './plan'
import {describe, type Described, inHardware, shrink, type Way} from './shrink'

/** Whether achat would find a place in it. */
export type Place = 'yes' | 'no' | 'unclear'

export type Asked = {file: File, step: Step, way: Way}
/** Times are those of the worker, because the page itself may stand still in the background. */
export type Told =
  | {kind: 'original', original: Described, place: Place}
  | {kind: 'started', at: number}
  | {kind: 'progress', at: number, done: number}
  | {kind: 'done', at: number, blob: Blob, plan: Plan, soundCopied: boolean}
  | {kind: 'result', result: Described, place: Place, hardware: boolean | null}
  | {kind: 'failed', at: number, why: string}

const tell = (told: Told) => postMessage(told)
const placeIn = async (file: File): Promise<Place> => {
  const {file: without, unclear} = await takeOutLocation(file)
  return without !== file ? 'yes' : unclear ? 'unclear' : 'no'
}

addEventListener('message', async ({data: {file, step, way}}: MessageEvent<Asked>) => {
  try {
    tell({kind: 'original', original: await describe(file), place: await placeIn(file)})
    tell({kind: 'started', at: Date.now()})
    const {blob, plan, soundCopied} = await shrink(file, step, way, done => tell({kind: 'progress', at: Date.now(), done}))
    tell({kind: 'done', at: Date.now(), blob, plan, soundCopied})
    const result = await describe(blob)
    tell({kind: 'result', result, place: await placeIn(new File([blob], 'smaller.mp4', {type: 'video/mp4'})), hardware: await inHardware(result.video.codec, plan, result.video.turned)})
  } catch (error) {
    tell({kind: 'failed', at: Date.now(), why: error instanceof Error ? error.message || error.name : String(error)})
  }
})
