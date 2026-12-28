/** Lines in a row that are the same in both versions, or are only in the old or the new one. */
export interface Part {
  kind: 'same' | 'gone' | 'new'
  lines: readonly string[]
}
/** What's shown of a comparison: the changes with some lines around them, and how many lines were left out between two of these. */
export type Shown = readonly Part[] | {leftOut: number}

/** More than this takes too long, and memory. It's two versions of 2000 lines without a common beginning or end. */
const MOST_COMPARED = 4_000_000
/** In a longer line, nobody finds what changed. */
const LONGEST_LINE = 400
const AROUND = 3

const lengthOf = (lines: readonly string[]) => lines.reduce((sum, line) => sum + line.length + 1, 0)
/** Puts those of the same kind together. */
const joined = (steps: readonly {kind: Part['kind']; line: string}[]): Part[] => {
  const parts: {kind: Part['kind']; lines: string[]}[] = []
  for (const {kind, line} of steps) {
    const last = parts.at(-1)
    if (last?.kind === kind) last.lines.push(line)
    else parts.push({kind, lines: [line]})
  }
  return parts
}

/** The longest row of lines that both have. What moved is gone in one place and new in the other. */
const between = (before: readonly string[], now: readonly string[]): Part[] => {
  const width = now.length + 1
  /** How many lines both have in common from here on. No version has 65536 lines. */
  const common = new Uint16Array((before.length + 1) * width)
  for (let i = before.length - 1; i >= 0; i--) for (let j = now.length - 1; j >= 0; j--) {
    common[i * width + j] = before[i] === now[j] ? common[(i + 1) * width + j + 1] + 1 : Math.max(common[(i + 1) * width + j], common[i * width + j + 1])
  }
  const steps: {kind: Part['kind']; line: string}[] = []
  let [i, j] = [0, 0]
  while (i < before.length || j < now.length) {
    if (i < before.length && j < now.length && before[i] === now[j]) {
      steps.push({kind: 'same', line: before[i]})
      i++
      j++
    } else if (j === now.length || (i < before.length && common[(i + 1) * width + j] >= common[i * width + j + 1])) steps.push({kind: 'gone', line: before[i++]})
    else steps.push({kind: 'new', line: now[j++]})
  }
  return joined(steps)
}

/**
 * What changed from one version to the next. The parts in a row are all of both: without those that are new it's the old
 * version, and without those that are gone the new one. Null if somebody would see less in it than in all of the code.
 */
export const compare = (before: string, now: string): readonly Part[] | null => {
  const [old, next] = [before.split('\n'), now.split('\n')]
  const shorter = Math.min(old.length, next.length)
  let start = 0
  while (start < shorter && old[start] === next[start]) start++
  let end = 0
  while (end < shorter - start && old.at(-1 - end) === next.at(-1 - end)) end++
  const [oldMiddle, nextMiddle] = [old.slice(start, old.length - end), next.slice(start, next.length - end)]
  if (oldMiddle.length * nextMiddle.length > MOST_COMPARED) return null
  const parts = [{kind: 'same' as const, lines: old.slice(0, start)}, ...between(oldMiddle, nextMiddle), {kind: 'same' as const, lines: old.slice(old.length - end)}].filter(({lines}) => lines.length)
  const [same, changed] = [parts.filter(({kind}) => kind === 'same'), parts.filter(({kind}) => kind !== 'same')]
  const isLittleLeft = lengthOf(same.flatMap(({lines}) => lines)) * 5 < now.length
  return isLittleLeft || changed.some(({lines}) => lines.some(({length}) => length > LONGEST_LINE)) ? null : parts
}

/** Leaves out what's far from any change, but never a single line: saying so would take as much room. */
export const nearChanges = (parts: readonly Part[]): readonly Shown[] => {
  const shown: (Part[] | {leftOut: number})[] = []
  const show = (part: Part) => {
    if (!part.lines.length) return
    const last = shown.at(-1)
    if (Array.isArray(last)) last.push(part)
    else shown.push([part])
  }
  parts.forEach((part, i) => {
    const {kind, lines} = part
    const [after, before] = [i === 0 ? 0 : AROUND, i === parts.length - 1 ? 0 : AROUND]
    const leftOut = lines.length - after - before
    if (kind !== 'same' || leftOut < 2) return show(part)
    show({kind, lines: lines.slice(0, after)})
    shown.push({leftOut})
    show({kind, lines: lines.slice(lines.length - before)})
  })
  return shown
}
