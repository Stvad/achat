import type {ChatApi, Doubt, Identity, Person, RoomPerson} from './api'
import type {ChatCore} from './core'
import {inDiffs} from './diffs'
import {createEverVerified} from './everVerified'
import {follow, type Followed} from './follow'
import {createPeople} from './people'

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
  people: readonly RoomPerson[]
  /** Null once that failed. The next round tries again. */
  members: Followed | null
  /** Whether achat hears by now when somebody comes or goes. */
  isFollowed: boolean
  /** Who is here isn't known, or may have changed unseen. */
  isStale: boolean
  /** Counts those moments, so that an answer from before the last one isn't taken for the current one. */
  changes: number
  /** `people` is an answer, if perhaps an old one. */
  isRead: boolean
  /** Everyone here was looked at once. */
  isSettled: boolean
  watchers: number
}

export const createIdentities = (core: ChatCore): ChatApi['identities'] & {
  /** For right before something is sent. Rejects if it might go to an identity that isn't the verified one. */
  checkBeforeSending(roomId: string): Promise<void>
  /** Whether someone there isn't who was verified any more, also if that was only ever seen by the engine. */
  hasChanged(roomId: string): Promise<boolean>
} => {
  const {engine, engine: {rpc}, userId, rooms, changed, onDispose} = core
  const people = createPeople(core)
  const known = new Map<string, Identity>()
  const latest = new Map<string, number>()
  const watched = new Map<string, Watched>()
  const everVerified = createEverVerified(userId)
  let looks = 0

  /** Who somebody is. achat's own memory of whom the person has verified counts as well as the engine's. */
  const securityOf = async (personId: string) => {
    const ask = (id: string) => rpc.encryption.userSecurity({user_id: id})
    const isInDoubt = ({verification, verification_violation: isBroken}: Awaited<ReturnType<typeof ask>>) => verification === 'unverified' && !isBroken && everVerified.has(personId)
    const now = await ask(personId)
    if (!isInDoubt(now) || (await ask(userId).catch(() => null))?.verification !== 'verified') return now
    const again = await ask(personId) // the first can be from before the account's own keys were here, when nobody is verified
    return isInDoubt(again) ? {...again, verification_violation: true} : again
  }

  const look = async (personId: string): Promise<Identity> => {
    const mine = ++looks
    latest.set(personId, mine)
    try {
      const {verification, verification_violation: isBroken, devices} = await securityOf(personId)
      const trust = isBroken ? 'changed' : verification === 'verified' ? 'verified' : verification === 'unverified' ? 'unverified' : 'none'
      const found: Identity = {trust, unconfirmed: devices.filter(({cross_signed}) => !cross_signed).map(({device_id, display_name}) => display_name || device_id)}
      if (latest.get(personId) !== mine) return found
      if (isWatched(found)) everVerified.add(personId)
      if (!isSame(known.get(personId), found)) {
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

  /** Those who were verified always, and in a small room also whoever may have become so, or wasn't seen yet.
   *  Someone without an identity may have one by the next time that the room is opened. */
  const toLookAt = (those: readonly Person[], who: 'verified' | 'all' | 'opening') => those.map(({id}) => id).filter(id => {
    const identity = known.get(id)
    return everVerified.has(id) || (those.length <= MANY && (!identity || who === 'opening' || (who === 'all' && identity.trust === 'unverified')))
  })
  const othersIn = async (roomId: string): Promise<readonly RoomPerson[]> => (await people.inRoom(roomId)).filter(({me}) => !me)
  const readRoom = async (roomId: string) => {
    const room = watched.get(roomId)
    if (!room) return
    const {changes} = room
    const others = await othersIn(roomId)
    if (watched.get(roomId) !== room || room.changes !== changes) return
    room.isStale = !room.isFollowed
    room.people = others
    if (!room.isRead) {
      room.isRead = true
      void changed()
    }
    await lookAt(toLookAt(room.people, room.isSettled ? 'all' : 'opening'))
    room.isSettled = true
    void changed()
  }
  /** What fails is read again in the next round. */
  const read = (roomId: string) => readRoom(roomId).catch(error => {
    console.warn('Who is in the room isn’t known', error)
    void changed()
  })

  const markStale = (room: Watched) => {
    room.isStale = true
    room.changes++
  }
  const followRoom = (roomId: string, room: Watched) => {
    const reread = () => {
      markStale(room)
      void read(roomId)
    }
    const members = follow(engine, () => rpc.members.subscribe({room_id: roomId}), () => {
      room.isFollowed = true
      reread()
    }, reread)
    room.members = members
    members.started.catch(error => {
      room.members = null
      console.warn('Changes to who is in the room aren’t followed', error)
    })
  }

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
      watched.forEach((room, roomId) => { if (!room.members) followRoom(roomId, room) })
      await Promise.all([...watched].filter(([, {isStale}]) => isStale).map(([roomId]) => read(roomId)))
      await lookAt([...new Set([...watched.values()].flatMap(room => toLookAt(room.people, now)))])
    }
    isOn = false
  }
  const timer = setInterval(() => void lookAgain('all'), LOOK_AGAIN_MS)
  onDispose(() => {
    clearInterval(timer)
    watched.forEach(({members}) => members?.stop())
    watched.clear()
  })
  // After a while without a connection, a lot can be different. New keys come with their first message.
  onDispose(engine.onEvent(event => {
    if (event.type === 'sync_status' && event.state === 'live') {
      watched.forEach(markStale)
      void lookAgain('all')
      return
    }
    if (event.type === 'sending_held_back') return void lookAt(event.user_ids)
    if (event.type !== 'timeline_diff') return
    // The engine tries before anyone here listens, and what a message says about it comes with the messages.
    const why = inDiffs(event.diffs).map(({send_state: state}) => (state?.status === 'failed' ? state.blocked : null))
    void lookAt([...new Set(why.flatMap(blocked => (blocked?.kind === 'identity_changed' ? blocked.user_ids : [])))])
    if (watched.size > 0) void lookAgain('verified')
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
        room = {people: [], members: null, isFollowed: false, isStale: true, changes: 0, isRead: false, isSettled: false, watchers: 0}
        watched.set(roomId, room)
        followRoom(roomId, room)
        void read(roomId)
      }
      room.watchers++
      let isWatching = true
      return () => {
        if (!isWatching) return
        isWatching = false
        if (--room.watchers > 0 || watched.get(roomId) !== room) return
        room.members?.stop()
        watched.delete(roomId)
      }
    },
    others: roomId => {
      const room = watched.get(roomId)
      return room?.isRead ? room.people : null
    },
    isAloneWith: (roomId, personId) => {
      const room = watched.get(roomId)
      return !!room?.isSettled && !room.isStale && room.people.length === 1 && room.people[0].id === personId
    },
    doubts,
    mayWrite: roomId => !doubts(roomId).some(({trust}) => trust === 'changed'),
    checkBeforeSending: async roomId => {
      if (!everVerified.size || isPlain(roomId)) return
      const room = watched.get(roomId)
      const cantTell = (error: unknown) => { throw new Error('Who is here can’t be checked right now, so nothing was sent.', {cause: error}) }
      const others = room && !room.isStale ? room.people : await othersIn(roomId).catch(cantTell)
      const found = await Promise.all(others.map(({id}) => id).filter(id => everVerified.has(id)).map(look)).catch(cantTell)
      if (found.some(({trust}) => trust === 'changed')) throw new Error('Someone here isn’t who you verified any more, so nothing was sent. The chat with them says more.')
    },
    hasChanged: async roomId => {
      if (isPlain(roomId)) return false
      const others = (await othersIn(roomId)).map(({id}) => id)
      await lookAt(others.filter(id => known.get(id)?.trust !== 'none'))
      return others.some(id => known.get(id)?.trust === 'changed')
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
