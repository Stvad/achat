import type {CodePart} from '@/app/extensionPoints'
import {colourCode} from './colourCode'

const tell = (parts: readonly CodePart[] | null) => postMessage(parts)
onmessage = ({data}: MessageEvent<string>) => {
  try {
    tell(colourCode(data))
  } catch {
    tell(null) // not JavaScript, or newer than this knows
  }
}
