import {countUnseen, hasMuchBlank, inCommon, MOST_MARKS} from './code'

/** Lines in a row that are the same in both versions, or are only in the old or the new one. */
export interface Part {
  kind: 'same' | 'gone' | 'new'
  lines: readonly string[]
}
/** What's shown of a comparison: the changes with some lines around them, and how many lines were left out between two of these. */
export type Piece = readonly Part[] | {leftOut: number}

/** Pairs of lines that are compared at once, and lines or pairs that are looked at in all. More takes too long, and memory: the first is two stretches of 2000 lines. */
const [MOST_AT_ONCE, MOST_IN_ALL] = [4_000_000, 16_000_000]
/** Each is a box of its own on the page. */
const MOST_CHANGED = 20_000
/** In characters of both. Comparing them takes about five times as much memory, and a phone that runs out of it ends achat. */
const MOST_TO_COMPARE = 50_000_000
/** In a longer line, nobody finds what changed. */
const LONGEST_LINE = 400
const LONGEST_AROUND = 10_000
const AROUND = 3

const lengthOf = (lines: readonly string[]) => lines.reduce((sum, line) => sum + line.length + 1, 0)
interface Step {
  kind: Part['kind']
  line: string
}
const joined = (steps: readonly Step[]): Part[] => {
  const parts: {kind: Part['kind']; lines: string[]}[] = []
  for (const {kind, line} of steps) {
    const last = parts.at(-1)
    if (last?.kind === kind) last.lines.push(line)
    else parts.push({kind, lines: [line]})
  }
  return parts
}

/** The longest row of lines that both have. What moved is gone in one place and new in the other. */
const between = (before: readonly string[], now: readonly string[]): Step[] => {
  const width = now.length + 1
  /** How many lines both have in common from here on. Never 65536 with so few pairs. */
  const common = new Uint16Array((before.length + 1) * width)
  for (let i = before.length - 1; i >= 0; i--) for (let j = now.length - 1; j >= 0; j--) {
    common[i * width + j] = before[i] === now[j] ? common[(i + 1) * width + j + 1] + 1 : Math.max(common[(i + 1) * width + j], common[i * width + j + 1])
  }
  const steps: Step[] = []
  let [i, j] = [0, 0]
  while (i < before.length || j < now.length) {
    if (i < before.length && j < now.length && before[i] === now[j]) {
      steps.push({kind: 'same', line: before[i]})
      i++
      j++
    } else if (j === now.length || (i < before.length && common[(i + 1) * width + j] >= common[i * width + j + 1])) steps.push({kind: 'gone', line: before[i++]})
    else steps.push({kind: 'new', line: now[j++]})
  }
  return steps
}

/** Pairs of the same line that's there only once in each, as many as come in the same order in both. */
const landmarks = (before: readonly string[], now: readonly string[]): [number, number][] => {
  /** Where each line is, or -1 if it's there several times. */
  const placesIn = (lines: readonly string[]) => {
    const places = new Map<string, number>()
    lines.forEach((line, i) => places.set(line, places.has(line) ? -1 : i))
    return places
  }
  const [old, next] = [placesIn(before), placesIn(now)]
  const pairs = [...old].flatMap(([line, i]): [number, number][] => (i >= 0 && (next.get(line) ?? -1) >= 0 ? [[i, next.get(line)!]] : []))
  /** The pair that ends the best row of each length so far, and for each pair the one before it. */
  const [ends, previous]: [number[], number[]] = [[], []]
  pairs.forEach(([, j], nth) => {
    let [low, high] = [0, ends.length]
    while (low < high) {
      const middle = (low + high) >> 1
      if (pairs[ends[middle]][1] < j) low = middle + 1
      else high = middle
    }
    previous[nth] = low ? ends[low - 1] : -1
    ends[low] = nth
  })
  const row: [number, number][] = []
  for (let nth = ends.at(-1) ?? -1; nth >= 0; nth = previous[nth]) row.push(pairs[nth])
  return row.reverse()
}

/** Large code is cut at its landmarks, and what's between two of them compared by itself. Null if that's still too much. */
const inPieces = (before: readonly string[], now: readonly string[], mostAtOnce: number): Step[] | null => {
  let left = MOST_IN_ALL
  const steps: Step[] = []
  const same = (lines: readonly string[]) => lines.forEach(line => steps.push({kind: 'same', line}))
  const go = (old: readonly string[], next: readonly string[]): boolean => {
    const shorter = Math.min(old.length, next.length)
    const start = inCommon(shorter, nth => old[nth] === next[nth])
    const end = inCommon(shorter - start, nth => old.at(-1 - nth) === next.at(-1 - nth))
    const [a, b] = [old.slice(start, old.length - end), next.slice(start, next.length - end)]
    same(old.slice(0, start))
    const pairs = a.length * b.length
    if (pairs <= Math.min(mostAtOnce, left)) {
      left -= pairs
      between(a, b).forEach(step => steps.push(step))
    } else {
      // Looking for them takes time as well, and code can be written so that each look finds only one.
      left -= a.length + b.length
      const found = left < 0 ? [] : landmarks(a, b)
      if (!found.length) return false
      let [i, j] = [0, 0]
      for (const [atOld, atNext] of found) {
        if (!go(a.slice(i, atOld), b.slice(j, atNext))) return false
        same([a[atOld]])
        ;[i, j] = [atOld + 1, atNext + 1]
      }
      if (!go(a.slice(i), b.slice(j))) return false
    }
    same(old.slice(old.length - end))
    return true
  }
  return go(before, now) ? steps : null
}

/**
 * What changed from one version to the next. The parts in a row are all of both: without those that are new it's the old
 * version, and without those that are gone the new one. Null if somebody would see less in it than in all of the code.
 */
export const compare = (before: string, now: string, mostAtOnce = MOST_AT_ONCE): readonly Part[] | null => {
  if (before.length + now.length > MOST_TO_COMPARE) return null
  const steps = inPieces(before.split('\n'), now.split('\n'), mostAtOnce)
  if (!steps) return null
  const parts = joined(steps)
  const [same, changed] = [parts.filter(({kind}) => kind === 'same'), parts.filter(({kind}) => kind !== 'same')]
  const isLittleLeft = lengthOf(same.flatMap(({lines}) => lines)) * 5 < now.length
  const isTooMuch = changed.reduce((sum, {lines}) => sum + lines.length, 0) > MOST_CHANGED
  if (isLittleLeft || isTooMuch || changed.some(({lines}) => lines.some(({length}) => length > LONGEST_LINE))) return null
  // With the lines around them, which can be of any length, and all of that is drawn at once.
  const shown = nearChanges(parts).flatMap(piece => ('leftOut' in piece ? [] : piece.flatMap(({lines}) => lines)))
  return shown.some(({length}) => length > LONGEST_AROUND) || hasMuchBlank(shown.join('\n')) || shown.reduce((sum, line) => sum + countUnseen(line), 0) > MOST_MARKS ? null : parts
}

/** Leaves out what's far from any change, but never a single line: saying so would take as much room. */
export const nearChanges = (parts: readonly Part[]): readonly Piece[] => {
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

/** What's shown of all that. */
export const changesIn = (before: string, now: string): readonly Piece[] | null => {
  const parts = compare(before, now)
  return parts && nearChanges(parts)
}
