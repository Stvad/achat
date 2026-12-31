import type {CodePart} from '@/app/extensionPoints'
import {colour} from './colour'

export interface Asked {
  code: string
  language: string
}
export type Told = 'ready' | readonly CodePart[]

const tell = (told: Told) => postMessage(told)
onmessage = ({data: {code, language}}: MessageEvent<Asked>) => tell(colour(code, language))
tell('ready')
