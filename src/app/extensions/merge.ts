import type {OwnExtension} from '@/chat/api'

type Offs = OwnExtension['offs']
export const isOn = ({offs}: Pick<OwnExtension, 'offs'>) => Object.values(offs).every(([times, takenBack]) => times === takenBack)
/** `device` is a name that no other device has. */
export const switchedOff = ({offs}: Pick<OwnExtension, 'offs'>, device: string): Offs => {
  const [times, takenBack] = offs[device] ?? [0, 0]
  return {...offs, [device]: [times + 1, takenBack]}
}
export const switchedOn = ({offs}: Pick<OwnExtension, 'offs'>): Offs => Object.fromEntries(Object.entries(offs).map(([device, [times]]) => [device, [times, times]]))

/** Whether it was off in between, though it may be on again. */
export const wasSwitchedOffSince = (before: OwnExtension, after: OwnExtension) => Object.entries(after.offs).some(([device, [times]]) => times > (before.offs[device]?.[0] ?? 0))

/** `from` is last, and with one this comes first in `merge`: an achat that doesn't know of it yet gives the rest back without it.
 *  The same goes for `sentAt` in there. */
export const contentOf = ({carried, name, from, hash, at, rooms, removed}: OwnExtension) =>
  JSON.stringify([!removed, name, hash, at, rooms, carried?.eventId, from ? [from.id, from.name, from.isChanged, from.isSure, ...(from.sentAt === undefined ? [] : [from.sentAt])] : null])

/**
 * One extension as two devices have it, each perhaps with changes that the other doesn't know. Whatever the order in
 * which devices hear of each other, all end up with the same.
 *
 * Being on is counted apart from the rest. Otherwise a new version from a device that didn't know would switch on what
 * was switched off. And it's counted for each device: an off holds until someone who knew of it switches it on, however
 * often it went on and off elsewhere.
 *
 * So it can be on by one device's word, with code by another's. That's right only because `hash` never names code that
 * the person didn't agree to.
 */
export const merge = (a: OwnExtension, b: OwnExtension): OwnExtension => {
  const {id, carried, name, from, hash, at, rooms, removed, changes} = a.changes !== b.changes ? (a.changes > b.changes ? a : b) : contentOf(a) <= contentOf(b) ? a : b
  const offs = Object.fromEntries([...new Set([...Object.keys(a.offs), ...Object.keys(b.offs)])].sort().map(device => {
    const [ofA, ofB] = [a, b].map(({offs}) => offs[device] ?? [0, 0])
    return [device, [Math.max(ofA[0], ofB[0]), Math.max(ofA[1], ofB[1])] as const]
  }))
  return {id, carried, name, from, hash, at, rooms, removed, changes, offs}
}

const allOf = (extension: OwnExtension) => JSON.stringify([extension.id, extension.changes, contentOf(extension), Object.entries(extension.offs).sort(([a], [b]) => (a < b ? -1 : 1))])
export const isSame = (a: OwnExtension | undefined, b: OwnExtension | undefined) => a === b || (!!a && !!b && allOf(a) === allOf(b))
