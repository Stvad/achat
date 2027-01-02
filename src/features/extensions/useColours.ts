import {useEffect, useState} from 'react'
import type {CodePart} from '@/app/extensionPoints'
import {askWorker} from './askWorker'

/** In characters. Longer code stays plain: each word with a colour is an element once it's near the screen, and is kept until then. */
export const MOST_COLOURED = 500_000
const NONE: readonly CodePart[] = []

/** The colours of an extension's code, worked out on a thread of its own. None until they're there, and none for what isn't JavaScript. Not by `codeColoursFacet`:
 *  an extension could give the next one's code colours that mislead. */
export const useColours = (code: string | null): readonly CodePart[] => {
  const [found, setFound] = useState<{code: string; parts: readonly CodePart[]} | null>(null)
  useEffect(() => {
    if (code === null || code.length > MOST_COLOURED) return
    return askWorker<readonly CodePart[]>(() => new Worker(new URL('./colourCodeWorker.ts', import.meta.url), {type: 'module'}), code, parts => { if (parts) setFound({code, parts}) }, 'Code stays without colours')
  }, [code])
  return found?.code === code ? found.parts : NONE
}
