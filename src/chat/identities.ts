import type {ChatApi, Doubt, Identity, Person} from './api'
import type {ChatCore} from './core'
import {createEverVerified} from './everVerified'
import {follow} from './follow'
import {tellApart} from './lookalike'
import {toPerson} from './people'

/** The engine doesn't say when somebody's identity changes, or is verified elsewhere, so people are looked at
 *  again. It answers from this device. */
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
  /** Who is here isn't known, or may have changed unseen. */
  isStale: boolean
  /** Everyone here was looked at once. */
  isSettled: boolean
  watchers: number
  stop: () => void
}

export const createIdentities = (core: ChatCore): ChatApi['identities'] & {
  /** For right before something is sent. Rejects if it might go to an identity that isn't the verified one. */
  checkBeforeSending(roomId: string): Promise<void>
} => {
  const {engine, engine: {rpc}, userId, rooms, changed, onDispose} = core
  const known = new Map<string, Identity>()
  const latest = new Map<string, number>()
  const watched = new Map<string, Watched>()
  const everVerified = createEverVerified(userId)
  let looks = 0

  const look = async (personId: string): Promise<Identity> => {
    const mine = ++looks
    latest.set(personId, mine)
    try {
      const {verification, verification_violation: isBroken, devices} = await rpc.encryption.userSecurity({user_id: personId})
      const trust = isBroken ? 'changed' : verification === 'verified' ? 'verified' : verification === 'unverified' ? 'unverified' : 'none'
      const found: Identity = {trust, unconfirmed: devices.filter(({cross_signed}) => !cross_signed).map(({device_id, display_name}) => display_name || device_id)}
      if (isWatched(found)) everVerified.add(personId)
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

  /** Those who were verified always, and in a small room also whoever may have become so, or wasn't seen yet. */
  const toLookAt = (people: readonly Person[], who: 'verified' | 'all') => people.map(({id}) => id).filter(id => {
    const identity = known.get(id)
    return everVerified.has(id) || (people.length <= MANY && (!identity || (who === 'all' && identity.trust === 'unverified')))
  })
  const othersIn = async (roomId: string) =>
    (await rpc.members.list({room_id: roomId, memberships: ['join', 'invite']})).filter(({user_id}) => user_id !== userId)
  const readRoom = async (roomId: string) => {
    const members = await othersIn(roomId)
    const room = watched.get(roomId)
    if (!room) return
    room.isStale = false
    const names = tellApart(members.map(({user_id: id, display_name: name}) => ({id, name})))
    room.people = members.map(member => ({...toPerson(member, userId), name: names.get(member.user_id)!}))
    await lookAt(toLookAt(room.people, 'all'))
    room.isSettled = true
    void changed()
  }
  /** What fails is read again in the next round. */
  const read = (roomId: string) => readRoom(roomId).catch(error => console.warn('Who is in the room isn’t known', error))

  /** One round at a time, and one more if something happened meanwhile. */
  let isOn = false
  let next: 'verified' | 'all' | null = null
  const lookAgain = async (who: 'verified' | 'all') => {
    if (next !== 'all') next = who
    if (isOn) return
    isOn = true
    while (next) {
      const now: 'verified' | 'all' = next
      next = null
      await Promise.all([...watched].filter(([, {isStale}]) => isStale).map(([roomId]) => read(roomId)))
      await lookAt([...new Set([...watched.values()].flatMap(({people}) => toLookAt(people, now)))])
    }
    isOn = false
  }
  const timer = setInterval(() => void lookAgain('all'), LOOK_AGAIN_MS)
  onDispose(() => {
    clearInterval(timer)
    watched.forEach(({stop}) => stop())
    watched.clear()
  })
  // After a while without a connection, a lot can be different. New keys come with their first message.
  onDispose(engine.onEvent(event => {
    if (event.type === 'sync_status' && event.state === 'live') {
      watched.forEach(room => { room.isStale = true })
      void lookAgain('all')
    } else if (event.type === 'timeline_diff' && watched.size > 0) void lookAgain('verified')
  }))

  /** Null means that it isn't known yet. */
  const isPlain = (roomId: string) => rooms().find(({room_id}) => room_id === roomId)?.encrypted === false
  const doubts = (roomId: string): readonly Doubt[] => {
    if (isPlain(roomId)) return []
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
        const members = follow(engine, () => rpc.members.subscribe({room_id: roomId}), () => {}, () => void read(roomId))
        members.started.catch(error => console.warn('Changes to who is in the room aren’t followed', error))
        room = {people: [], isStale: true, isSettled: false, watchers: 0, stop: members.stop}
        watched.set(roomId, room)
        void read(roomId)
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
    isAloneWith: (roomId, personId) => {
      const room = watched.get(roomId)
      return !!room?.isSettled && room.people.length === 1 && room.people[0].id === personId
    },
    doubts,
    mayWrite: roomId => !doubts(roomId).some(({trust}) => trust === 'changed'),
    checkBeforeSending: async roomId => {
      if (!everVerified.size || isPlain(roomId)) return
      const room = watched.get(roomId)
      const cantTell = (error: unknown) => { throw new Error('Who is here can’t be checked right now, so nothing was sent.', {cause: error}) }
      const ids = room && !room.isStale ? room.people.map(({id}) => id) : (await othersIn(roomId).catch(cantTell)).map(({user_id}) => user_id)
      const found = await Promise.all(ids.filter(id => everVerified.has(id)).map(look)).catch(cantTell)
      if (found.some(({trust}) => trust === 'changed')) throw new Error('Someone here isn’t who you verified any more, so nothing was sent. The chat with them says more.')
    },
    acceptChange: async personId => {
      // By now they may count as verified again. Then the engine should go on watching over that.
      if ((await look(personId)).trust !== 'changed') return
      await rpc.encryption.withdrawVerification({user_id: personId})
      everVerified.delete(personId)
      await look(personId)
    },
  }
}
