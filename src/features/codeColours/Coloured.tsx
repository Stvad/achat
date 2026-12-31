import {useEffect, useState} from 'react'
import {useRoomFacet} from '@/app/context'
import {codeColoursFacet, type CodeColours, type CodePart} from '@/app/extensionPoints'
import './codeColours.css'

/** Those that can be drawn, in order and not overlapping. What finds them may be an extension. */
export const usable = (found: readonly CodePart[], code: string): CodePart[] => {
  let until = 0
  return found.toSorted((a, b) => a.start - b.start).filter(({start, end}) => {
    const fits = Number.isInteger(start) && Number.isInteger(end) && start >= until && start < end && end <= code.length
    if (fits) until = end
    return fits
  })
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
  const {parts} = found
  return [
    ...parts.flatMap(({start, end, colour}, i) => [code.slice(parts[i - 1]?.end ?? 0, start), <span key={start} className={`code-${colour}`}>{code.slice(start, end)}</span>]),
    code.slice(parts.at(-1)!.end),
  ]
}
