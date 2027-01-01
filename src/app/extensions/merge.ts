import type {OwnExtension} from '@/chat/api'

type Offs = OwnExtension['offs']
type Counts = NonNullable<OwnExtension['asks']>
export const isOn = ({offs}: Pick<OwnExtension, 'offs'>) => Object.values(offs).every(([times, takenBack]) => times === takenBack)
/** `device` is a name that no other device has. */
export const switchedOff = ({offs}: Pick<OwnExtension, 'offs'>, device: string): Offs => {
  const [times, takenBack] = offs[device] ?? [0, 0]
  return {...offs, [device]: [times + 1, takenBack]}
}
export const switchedOn = ({offs}: Pick<OwnExtension, 'offs'>): Offs => Object.fromEntries(Object.entries(offs).map(([device, [times]]) => [device, [times, times]]))

/** Each device counts its own, so the higher number is the newer one. */
const mergeOffs = (a: Offs, b: Offs): Offs => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].sort().map(device => {
  const [ofA, ofB] = [a, b].map(offs => offs[device] ?? [0, 0])
  return [device, [Math.max(ofA[0], ofB[0]), Math.max(ofA[1], ofB[1])] as const]
}))
/** How often it was switched off on each device. */
export const timesOf = (offs: Offs): Counts => Object.fromEntries(Object.entries(offs).map(([device, [times]]) => [device, times]))
const mergeCounts = (a: Counts = {}, b: Counts = {}): Counts => Object.fromEntries([...new Set([...Object.keys(a), ...Object.keys(b)])].sort().map(device => [device, Math.max(a[device] ?? 0, b[device] ?? 0)]))
const inOrder = (counts: Counts) => JSON.stringify(Object.entries(counts).filter(([, times]) => times > 0).sort(([a], [b]) => (a < b ? -1 : 1)))
/** Whether new versions needn't ask. Any off and any "ask again" that the choice didn't know of ends it, on whichever device that was
 *  and however late it's heard. So does one by an achat that knows nothing of such choices. */
export const isTaking = ({takes, offs, asks = {}}: Pick<OwnExtension, 'takes' | 'offs' | 'asks'>) =>
  !!takes && inOrder(takes.offs) === inOrder(timesOf(offs)) && inOrder(takes.asks) === inOrder(asks)
export const askedAgain = ({asks = {}}: Pick<OwnExtension, 'asks'>, device: string): Counts => ({...asks, [device]: (asks[device] ?? 0) + 1})

type Came = NonNullable<OwnExtension['came']>
/** One that they've been told of. */
export const asTold = ({version, nth}: Came[number]): Came[number] => ({version, eventId: '', nth, told: true, hash: '', by: '', name: ''})
/** So many are kept, and those that are still news to one of the two, or “All right” would never get there. A device that hears of an
 *  older one only later tells it once more. */
const MOST_TOLD = 20
/** All that either knows of. Told on one is told on both, and nothing else takes one away. */
const mergeCame = (a: Came = [], b: Came = []): Came => {
  const inTheirOrder = (x: Came[number], y: Came[number]) => x.nth - y.nth || (JSON.stringify(x) < JSON.stringify(y) ? -1 : 1)
  const all = new Map<string, Came[number]>()
  for (const one of [...a, ...b].sort(inTheirOrder)) {
    const first = all.get(one.version) ?? one
    all.set(one.version, first.told || one.told ? asTold(first) : first)
  }
  const sorted = [...all.values()].sort(inTheirOrder)
  const isNewsTo = new Set([...a, ...b].filter(({told}) => !told).map(({version}) => version))
  const old = sorted.filter(({told}) => told).slice(0, -MOST_TOLD).filter(({version}) => !isNewsTo.has(version))
  return sorted.filter(one => !old.includes(one))
}

/** Whether it was off in between, though it may be on again. */
export const wasSwitchedOffSince = (before: OwnExtension, after: OwnExtension) => Object.entries(after.offs).some(([device, [times]]) => times > (before.offs[device]?.[0] ?? 0))

/** `from` is last, and with one this comes first in `merge`: an achat that doesn't know of it yet gives the rest back without it.
 *  The same goes for `sentAt` in there, and for what's only about one of a room, after it. */
export const contentOf = ({carried, name, from, hash, at, rooms, removed, version, takes, kept}: OwnExtension) =>
  JSON.stringify([!removed, name, hash, at, rooms, carried?.eventId, from ? [from.id, from.name, from.isChanged, from.isSure, ...(from.sentAt === undefined ? [] : [from.sentAt])] : null, ...(version || takes ? [[version ?? null, takes ? [takes.people, inOrder(takes.offs), inOrder(takes.asks)] : null]] : []), ...(kept ? [kept] : [])])

/** Two that say the same in other words, such as that a device switched it off no times, still have one that comes first. */
const orderOf = (extension: OwnExtension) => contentOf(extension) + JSON.stringify(extension.takes ?? null)

/**
 * One extension as two devices have it, each perhaps with changes that the other doesn't know. Whatever the order in
 * which devices hear of each other, all end up with the same.
 *
 * Being on is counted apart from the rest. Otherwise a new version from a device that didn't know would switch on what
 * was switched off. And it's counted for each device: an off holds until someone who knew of it switches it on, however
 * often it went on and off elsewhere.
 *
 * So it can be on by one device's word, with code by another's. That's right only because `hash` never names code that
 * the person didn't agree to, or that came without asking because they chose that (`takes`).
 */
export const merge = (a: OwnExtension, b: OwnExtension): OwnExtension => {
  const {id, carried, name, from, hash, at, rooms, removed, changes, version, takes, kept} = a.changes !== b.changes ? (a.changes > b.changes ? a : b) : orderOf(a) <= orderOf(b) ? a : b
  const asks = mergeCounts(a.asks, b.asks)
  const came = mergeCame(a.came, b.came)
  return {id, carried, name, from, hash, at, rooms, removed, changes, offs: mergeOffs(a.offs, b.offs), ...(version && {version}), ...(takes && {takes}), ...(Object.keys(asks).length > 0 && {asks}), ...(came.length > 0 && {came}), ...(kept && {kept})}
}

const allOf = (extension: OwnExtension) => JSON.stringify([extension.id, extension.changes, contentOf(extension), Object.entries(extension.offs).sort(([a], [b]) => (a < b ? -1 : 1)), inOrder(extension.asks ?? {}), extension.came ?? []])
export const isSame = (a: OwnExtension | undefined, b: OwnExtension | undefined) => a === b || (!!a && !!b && allOf(a) === allOf(b))
