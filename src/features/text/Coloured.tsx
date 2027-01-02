import {Fragment, useEffect, useState, type ReactNode} from 'react'
import {useRoomFacet} from '@/app/context'
import {codeColoursFacet, type CodeColours, type CodePart} from '@/app/extensionPoints'
import './codeColours.css'

/** Each is an element. What comes after them stays plain. */
export const MOST = 3000

const HALVES = /[\uD800-\uDBFF][\uDC00-\uDFFF]/
/** Whether an emoji would be cut in two there, and neither half could be drawn. */
const isInCharacter = (code: string, at: number) => at > 0 && HALVES.test(code.slice(at - 1, at + 1))

/** Those that can be drawn, in order and not overlapping. What finds them may be an extension. */
export const usable = (found: readonly CodePart[], code: string): CodePart[] => {
  let until = 0
  return found.toSorted((a, b) => a.start - b.start).filter(({start, end}) => {
    const fits = Number.isInteger(start) && Number.isInteger(end) && start >= until && start < end && end <= code.length && !isInCharacter(code, start) && !isInCharacter(code, end)
    if (fits) until = end
    return fits
  }).slice(0, MOST)
}

/** The one contributed last that knows the language has it, so a room's own beats achat's. */
const partsFor = async (code: string, language: string, contributed: readonly CodeColours[]): Promise<readonly CodePart[]> => {
  for (const {find} of contributed.toReversed()) {
    try {
      const parts = usable(await find(code, language), code)
      if (parts.length) return parts
    } catch (error) {
      console.warn('Code stays without colours', error)
    }
  }
  return []
}

/** In one piece: React takes quadratic time to put thousands of elements in the place of a text one by one. */
export const inColours = (code: string, parts: readonly CodePart[], show: (text: string) => ReactNode = text => text): ReactNode => (!parts.length ? show(code) : <Fragment key="coloured">{[
  ...parts.map(({start, end, colour}, i) => <Fragment key={start}>{show(code.slice(parts[i - 1]?.end ?? 0, start))}<span className={`code-${colour}`}>{show(code.slice(start, end))}</span></Fragment>),
  <Fragment key="rest">{show(code.slice(parts.at(-1)!.end))}</Fragment>,
]}</Fragment>)

/** Code that somebody sent. It's there at once, and its colours follow. */
export const Coloured = ({roomId, code, language}: {roomId: string; code: string; language: string}) => {
  const contributed = useRoomFacet(codeColoursFacet, roomId)
  const [found, setFound] = useState<{code: string; language: string; parts: readonly CodePart[]} | null>(null)
  useEffect(() => {
    let isShown = true
    void partsFor(code, language, contributed).then(parts => { if (isShown) setFound({code, language, parts}) })
    return () => { isShown = false }
  }, [code, language, contributed])
  if (!found?.parts.length || found.code !== code || found.language !== language) return code
  return inColours(code, found.parts)
}
