import type {OwnExtension} from '@/chat/api'

const contentOf = ({carried, name, hash, rooms, removed}: OwnExtension) => JSON.stringify([!removed, name, hash, rooms, carried?.eventId])

/**
 * One extension as two devices have it, each perhaps with changes that the other doesn't know. Whatever the order in
 * which devices hear of each other, all end up with the same.
 *
 * Being on is counted apart from the rest. Otherwise a new version from a device that didn't know would switch on what
 * was switched off. After as many switches on both, it's off.
 *
 * So one device's word that it's on can meet another's code. That's right only because `hash` never names code that the
 * person didn't agree to.
 */
export const merge = (a: OwnExtension, b: OwnExtension): OwnExtension => {
  const content = a.changes !== b.changes ? (a.changes > b.changes ? a : b) : contentOf(a) <= contentOf(b) ? a : b
  const {on, switches} = a.switches !== b.switches ? (a.switches > b.switches ? a : b) : {on: a.on && b.on, switches: a.switches}
  const {id, carried, name, hash, rooms, removed, changes} = content
  return {id, carried, name, hash, rooms, removed, changes, on, switches}
}

export const isSame = (a: OwnExtension | undefined, b: OwnExtension | undefined) =>
  a === b || (!!a && !!b && a.id === b.id && a.changes === b.changes && a.switches === b.switches && a.on === b.on && contentOf(a) === contentOf(b))
