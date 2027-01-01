import type {CodePart} from '@/app/extensionPoints'

/** What's in each of these pieces of the code, which are all of it in a row, counted from where that begins. */
export const partsIn = (lengths: readonly number[], parts: readonly CodePart[]): readonly (readonly CodePart[])[] => {
  let [begins, next] = [0, 0]
  return lengths.map(length => {
    const ends = begins + length
    const inThis: CodePart[] = []
    while (next < parts.length && parts[next].start < ends) {
      const {start, end, colour} = parts[next]
      const [from, to] = [Math.max(start, begins), Math.min(end, ends)]
      if (from < to) inThis.push({start: from - begins, end: to - begins, colour})
      if (end > ends) break // it goes on in the next one
      next++
    }
    begins = ends
    return inThis
  })
}
