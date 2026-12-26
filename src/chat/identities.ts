import type {ChatApi, Doubt, Identity, Person} from './api'
import type {ChatCore} from './core'
import {follow} from './follow'
import {tellApart} from './lookalike'
import {toPerson} from './people'

/** The engine doesn't say when somebody's identity changes, so those who were verified are looked at again. It
 *  answers from this device. */
export const LOOK_AGAIN_MS = 15_000
/** In a bigger room only people known to be verified are looked at, because the engine asks the server about
 *  each one who has no identity. */
const MANY = 100
const AT_ONCE = 8

const isSame = (a: Identity | undefined, b: Identity) => a?.trust === b.trust && a.unconfirmed.join('\n') === b.unconfirmed.join('\n')
/** A verified person whose identity changes is a warning, so they stay under watch. */
const isWatched = (identity: Identity | undefined) => identity?.trust === 'verified' || identity?.trust === 'changed'

interface Watched {
  people: readonly Person[]
  watchers: number
  stop: () => void
}

export const createIdentities = (core: ChatCore): ChatApi['identities'] => {
  const {engine, engine: {rpc}, userId, rooms, changed, onDispose} = core
  const known = new Map<string, Identity>()
  const latest = new Map<string, number>()
  const watched = new Map<string, Watched>()
  let looks = 0

  const look = async (personId: string): Promise<Identity> => {
    const mine = ++looks
    latest.set(personId, mine)
    try {
      const {verification, verification_violation: isBroken, devices} = await rpc.encryption.userSecurity({user_id: personId})
      const trust = isBroken ? 'changed' : verification === 'verified' ? 'verified' : verification === 'unverified' ? 'unverified' : 'none'
      const found: Identity = {trust, unconfirmed: devices.filter(({cross_signed}) => !cross_signed).map(({device_id, display_name}) => display_name || device_id)}
      if (latest.get(personId) === mine && !isSame(known.get(personId), found)) {
        known.set(personId, found)
        void changed()
      }
      return found
    } catch (error) {
      // Nobody counts as verified on the strength of an old answer. A warning stays.
      if (latest.get(personId) === mine && known.get(personId)?.trust === 'verified') {
        known.delete(personId)
        void changed()
      }
      throw error
    }
  }
  const lookAt = async (ids: readonly string[]) => {
    for (let i = 0; i < ids.length; i += AT_ONCE)
      await Promise.all(ids.slice(i, i + AT_ONCE).map(id => look(id).catch(error => console.warn('Who someone is couldn’t be checked', error))))
  }

  const readRoom = async (roomId: string) => {
    const members = (await rpc.members.list({room_id: roomId, memberships: ['join', 'invite']})).filter(({user_id}) => user_id !== userId)
    const room = watched.get(roomId)
    if (!room) return
    const names = tellApart(members.map(({user_id: id, display_name: name}) => ({id, name})))
    room.people = members.map(member => ({...toPerson(member, userId), name: names.get(member.user_id)!}))
    const ids = room.people.map(({id}) => id)
    await lookAt(ids.length > MANY ? ids.filter(id => isWatched(known.get(id))) : ids)
    void changed() // the names
  }
  const read = (roomId: string) => void readRoom(roomId).catch(error => console.warn('Who is in the room isn’t known', error))

  /** One round at a time, and one more if something happened meanwhile. */
  let round: 'none' | 'on' | 'again' = 'none'
  const lookAgain = async () => {
    if (round !== 'none') return void (round = 'again')
    do {
      round = 'on'
      await lookAt([...new Set([...watched.values()].flatMap(({people}) => people.map(({id}) => id)))].filter(id => isWatched(known.get(id))))
    } while ((round as string) === 'again')
    round = 'none'
  }
  const timer = setInterval(() => void lookAgain(), LOOK_AGAIN_MS)
  onDispose(() => {
    clearInterval(timer)
    watched.forEach(({stop}) => stop())
    watched.clear()
  })
  // After a while without a connection, a lot can be different. New keys come with their first message.
  onDispose(engine.onEvent(event => {
    if ((event.type === 'sync_status' && event.state === 'live') || (event.type === 'timeline_diff' && watched.size > 0)) void lookAgain()
  }))

  const doubts = (roomId: string): readonly Doubt[] => {
    if (rooms().find(({room_id}) => room_id === roomId)?.encrypted === false) return []
    return (watched.get(roomId)?.people ?? []).flatMap((person): Doubt[] => {
      const identity = known.get(person.id)
      return identity && (identity.trust === 'changed' || (identity.trust === 'verified' && identity.unconfirmed.length > 0)) ? [{person, ...identity}] : []
    })
  }

  return {
    of: personId => known.get(personId) ?? null,
    look,
    watch: roomId => {
      let room = watched.get(roomId)
      if (!room) {
        const members = follow(engine, () => rpc.members.subscribe({room_id: roomId}), () => {}, () => read(roomId))
        members.started.catch(error => console.warn('Changes to who is in the room aren’t followed', error))
        room = {people: [], watchers: 0, stop: members.stop}
        watched.set(roomId, room)
        read(roomId)
      }
      room.watchers++
      let isWatching = true
      return () => {
        if (!isWatching) return
        isWatching = false
        if (--room.watchers > 0 || watched.get(roomId) !== room) return
        room.stop()
        watched.delete(roomId)
      }
    },
    doubts,
    mayWrite: roomId => !doubts(roomId).some(({trust}) => trust === 'changed'),
    acceptChange: async personId => {
      await rpc.encryption.withdrawVerification({user_id: personId})
      await look(personId)
    },
  }
}
