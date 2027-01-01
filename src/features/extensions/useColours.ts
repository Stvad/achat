import {useEffect, useState} from 'react'
import type {CodePart} from '@/app/extensionPoints'

/** In characters. Longer code stays plain: each word with a colour is an element once it's near the screen, and is kept until then. */
export const MOST_COLOURED = 500_000
const LONGEST_MS = 20_000
const NONE: readonly CodePart[] = []

/** The colours of an extension's code, worked out on a thread of its own. None until they're there, and none for what isn't JavaScript. Not by `codeColoursFacet`:
 *  an extension could give the next one's code colours that mislead. */
export const useColours = (code: string | null): readonly CodePart[] => {
  const [found, setFound] = useState<{code: string; parts: readonly CodePart[]} | null>(null)
  useEffect(() => {
    if (code === null || code.length > MOST_COLOURED) return
    let worker: Worker
    try {
      worker = new Worker(new URL('./colourCodeWorker.ts', import.meta.url), {type: 'module'})
    } catch (error) {
      return console.warn('Code stays without colours', error)
    }
    const end = () => {
      clearTimeout(timer)
      worker.terminate()
    }
    const giveUp = (why: string) => {
      console.warn('Code stays without colours', why)
      end()
    }
    const timer = setTimeout(giveUp, LONGEST_MS, 'It took too long')
    worker.onmessage = ({data}: MessageEvent<readonly CodePart[] | null>) => {
      end()
      if (data) setFound({code, parts: data})
    }
    worker.onerror = ({message}) => giveUp(message)
    worker.postMessage(code)
    return end
  }, [code])
  return found?.code === code ? found.parts : NONE
}
