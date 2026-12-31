import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {FRIEND, SERVER, stateOf} from './bridgedChats.testing'
import {refusal} from './engine.testing'
import {joiningIn} from './joining.testing'

const BEA = '@b:x'
beforeEach(() => localStorage.clear())
/** As from a server that knows of no direct chats. */
const data = async () => null
const membership = (of: string, is: unknown) => ({type: 'm.room.member', state_key: of, content: {membership: is}})
const named = {type: 'm.room.name', state_key: '', content: {name: 'Holiday'}}
/** Nothing has happened there since it was made. */
const timeline = {timestampToEvent: async () => '$made'}

const write = async ({server, memory}: {server: () => Promise<unknown[]>; memory: string}) => {
  const invite = vi.fn(async () => null)
  const rpc = {
    rooms: {createDm: async () => '!r:x', invite},
    account: {data},
    members: {member: async () => ({membership: memory})},
    room_state: {fullState: server},
  }
  expect(await joiningIn({engine: {rpc}, userId: '@me:x', rooms: () => []}).direct(BEA)).toBe('!r:x')
  return invite
}

it('asks back someone who left without this device knowing yet', async () => {
  const invite = await write({memory: 'join', server: async () => [membership('@me:x', 'join'), membership(BEA, 'leave')]})
  expect(invite).toHaveBeenCalledExactlyOnceWith({room_id: '!r:x', user_id: BEA})
})

it('leaves someone alone who came back without this device knowing yet', async () => {
  expect(await write({memory: 'leave', server: async () => [membership('@me:x', 'leave'), membership(BEA, 'join')]})).not.toHaveBeenCalled()
})

it('goes by what it remembers when the server doesn’t say', async () => {
  const offline = async () => { throw new Error('offline') }
  expect(await write({memory: 'leave', server: offline})).toHaveBeenCalledOnce()
  expect(await write({memory: 'join', server: offline})).not.toHaveBeenCalled()
})

it('invites someone who was never in the chat that’s found', async () => {
  expect(await write({memory: 'unknown', server: async () => [membership('@me:x', 'join')]})).toHaveBeenCalledOnce()
})

it('says so when someone who left can’t be asked back, because nobody would read what’s written', async () => {
  const rpc = {
    rooms: {createDm: async () => '!r:x', invite: async () => { throw new Error('their server doesn’t answer') }},
    account: {data},
    room_state: {fullState: async () => [membership(BEA, 'leave')]},
  }
  await expect(joiningIn({engine: {rpc}, userId: '@me:x', rooms: () => []}).direct(BEA)).rejects.toThrow('doesn’t answer')
})

describe('with an invitation that waits', () => {
  /** As the engine gives a first one: it says that a chat is direct, but not with whom. */
  const invited = (room_id: string, more: object = {}) => ({room_id, state: 'invited', room_kind: 'text', is_direct: true, direct_targets: [], ...more})
  const joined = {room_id: '!joined:x', state: 'joined', room_kind: 'text', is_direct: true, direct_targets: [BEA]}
  const go = async (rooms: object[], from: Record<string, string>, inJoined = 'join') => {
    const createDm = vi.fn(async () => (rooms.includes(joined) ? joined.room_id : '!made:x'))
    const inviteTriage = async () => Object.entries(from).map(([room_id, inviter]) => ({room_id, inviter}))
    const rpc = {rooms: {createDm, invite: async () => null}, account: {data, inviteTriage}, room_state: {fullState: async ({room_id}: {room_id: string}) => [membership(BEA, room_id === joined.room_id ? inJoined : 'join')]}}
    return joiningIn({engine: {rpc}, userId: '@me:x', rooms: () => rooms}).direct(BEA)
  }

  it('goes to the one from this person, and makes no second chat', async () => {
    expect(await go([invited('!cleo:x'), invited('!bea:x')], {'!cleo:x': '@c:x', '!bea:x': BEA})).toBe('!bea:x')
  })

  it.each([true, false])('goes back to a chat that they ask this person back into (says that it’s direct: %s)', async is_direct => {
    expect(await go([invited('!bea:x', {is_direct, direct_targets: [BEA]})], {'!bea:x': BEA})).toBe('!bea:x')
  })

  it.each([
    ['to a group', invited('!other:x', {is_direct: false}), BEA],
    ['to a space, whatever that says of itself', invited('!other:x', {room_kind: 'space'}), BEA],
    ['from somebody else', invited('!other:x'), '@c:x'],
  ])('takes none %s', async (_, other, inviter) => {
    expect(await go([other], {'!other:x': inviter})).toBe('!made:x')
    expect(await go([other, invited('!bea:x')], {'!other:x': inviter, '!bea:x': BEA})).toBe('!bea:x')
  })

  it('stays with the chat that’s there already, unless they’ve left that one', async () => {
    const from = {'!bea:x': BEA}
    expect(await go([invited('!bea:x'), joined], from)).toBe(joined.room_id)
    expect(await go([invited('!bea:x'), joined], from, 'leave')).toBe('!bea:x')
  })
})

describe('with more than one chat with this person', () => {
  const chat = (room_id: string, at: number, more: object = {}) => ({room_id, state: 'joined', room_kind: 'text', is_direct: true, direct_targets: [BEA], is_tombstoned: false, encrypted: true as boolean | null, latest_event: {timestamp: at}, ...more})
  /** The engine takes the first that it heard of, whoever is still in it. `is` says who is in a room, unless that's just Bea. */
  const setUp = (rooms: ReturnType<typeof chat>[], is: Record<string, Record<string, string>>, {invitedBy = {} as Record<string, string>, direct = {} as unknown, offline = false, stateOf = {} as Record<string, 'fails' | 'never comes'>} = {}) => {
    const [invite, createDm] = [vi.fn(async () => null), vi.fn(async () => rooms.find(({state, is_tombstoned}) => state === 'joined' && !is_tombstoned)?.room_id ?? '!made:x')]
    const inRoom = (id: string) => is[id] ?? {[BEA]: 'join'}
    const online = async <T,>(answer: T) => { if (offline) throw new Error('offline'); return answer }
    const fullState = vi.fn(async ({room_id}: {room_id: string}) => {
      if (stateOf[room_id] === 'fails') throw new Error('busy')
      if (stateOf[room_id]) return new Promise<never>(() => {})
      const isEncrypted = rooms.find(room => room.room_id === room_id)?.encrypted !== false
      return online([...(isEncrypted ? [{type: 'm.room.encryption', state_key: ''}] : []), membership('@me:x', 'join'), ...Object.entries(inRoom(room_id)).map(([id, there]) => membership(id, there))])
    })
    const rpc = {
      rooms: {createDm, invite}, members: {member: async ({room_id}: {room_id: string}) => ({membership: inRoom(room_id)[BEA]})},
      account: {data: () => online(direct), inviteTriage: async () => Object.entries(invitedBy).map(([room_id, inviter]) => ({room_id, inviter}))},
      room_state: {fullState},
    }
    return {...joiningIn({engine: {rpc}, userId: '@me:x', rooms: () => rooms}), invite, createDm, fullState}
  }
  const go = async (...given: Parameters<typeof setUp>) => {
    const {direct, invite, createDm} = setUp(...given)
    return {roomId: await direct(BEA), asked: invite.mock.calls.flat(), made: createDm.mock.calls.length}
  }
  const [old, newer] = [chat('!old:x', 5), chat('!new:x', 3)]
  const [left, invited, banned] = ['leave', 'invite', 'ban'].map(is => ({[BEA]: is}))
  const isNew = {roomId: '!new:x', asked: [], made: 0}

  it('goes to the one where both are, and asks nobody back into the other', async () => {
    expect(await go([old, newer], {'!old:x': left})).toEqual(isNew)
    expect(await go([newer, old], {'!new:x': left})).toEqual({...isNew, roomId: '!old:x'})
    expect(await go([old, newer], {'!old:x': left}, {offline: true}), 'by what the engine remembers').toEqual(isNew)
    expect((await go([old], {'!old:x': left}, {offline: true})).asked, 'if there’s no other').toEqual([{room_id: '!old:x', user_id: BEA}])
  })

  it('goes to the one with the newest message if both are in several', async () => {
    expect((await go([newer, old], {})).roomId).toBe('!old:x')
  })

  it('rather goes where they are than where they’re only invited, and there rather than where they left', async () => {
    expect(await go([old, newer], {'!old:x': invited})).toEqual(isNew)
    expect(await go([old, newer], {'!old:x': left, '!new:x': invited})).toEqual(isNew)
    expect(await go([old, newer], {'!old:x': banned})).toEqual(isNew)
  })

  it.each(['join', 'invite'])('goes to the one that’s for the two of them alone, not where somebody else came later (%s)', async cleoIs => {
    expect(await go([old, newer], {'!old:x': {[BEA]: 'join', '@c:x': cleoIs}})).toEqual(isNew)
    expect((await go([old, newer], {'!old:x': {[BEA]: 'join', '@c:x': 'leave'}})).roomId, 'somebody who left').toBe('!old:x')
  })

  it('doesn’t count the helpers of a bridge of the person’s own, and only of that', async () => {
    const isOwn = (server: string) => server === SERVER
    const open = (state: unknown[], named = isOwn, friend = FRIEND) => {
      const rpc = {account: {data}, room_state: {fullState: async () => state}, members: {member: async () => ({membership: 'join'})}, rooms: {createDm: async () => '!as-engine:x'}}
      return joiningIn({engine: {rpc}, userId: '@me:x', rooms: () => [chat('!bridged:x', 1, {direct_targets: [friend]})]}, undefined, {isOwnBridge: named}).direct(friend)
    }
    expect(await open(stateOf())).toBe('!bridged:x')
    expect(await open(stateOf({more: [`@third:${SERVER}`]})), 'a third person').toBe('!as-engine:x')
    expect(await open(stateOf(), () => false), 'a bridge that isn’t theirs').toBe('!as-engine:x')
    const guest = stateOf({more: [BEA]}).filter(({state_key: id}) => id !== FRIEND)
    expect(await open(guest, isOwn, BEA), 'somebody from elsewhere, who was invited into it').toBe('!as-engine:x')
  })

  it('asks them back if they left all, unless they’ve invited this person', async () => {
    const all = {'!old:x': left, '!new:x': left}
    expect(await go([newer, old], all)).toEqual({roomId: '!new:x', asked: [{room_id: '!new:x', user_id: BEA}], made: 1})
    expect(await go([newer, old, chat('!third:x', 0, {state: 'invited'})], all, {invitedBy: {'!third:x': BEA}})).toEqual({...isNew, roomId: '!third:x'})
  })

  it('knows one that was joined a moment ago, which the engine’s list doesn’t call direct yet', async () => {
    const justJoined = chat('!new:x', 3, {is_direct: false, direct_targets: []})
    const direct = {[BEA]: ['!old:x', '!new:x']}
    for (const is of [left, invited, banned]) expect(await go([old, justJoined], {'!old:x': is}, {direct})).toEqual(isNew)
    expect(await go([justJoined], {}, {direct})).toEqual(isNew)
  })

  it.each([null, 'x', {[BEA]: null}, {[BEA]: 'x'}, {[BEA]: [7, null]}, {[BEA]: ['!group:x'], '@c:x': ['!group:x']}])('asks them back into the old one if the server says nothing better (%j)', async direct => {
    const group = chat('!group:x', 9, {is_direct: false, direct_targets: []})
    expect((await go([old, group], {'!old:x': left}, {direct})).asked).toEqual([{room_id: '!old:x', user_id: BEA}])
  })

  it('takes none that was closed, that this person left, that’s with others too, or that isn’t direct', async () => {
    for (const more of [{is_tombstoned: true}, {state: 'left'}, {direct_targets: [BEA, '@c:x']}, {is_direct: false}]) expect((await go([newer, chat('!other:x', 9, more)], {})).roomId).toBe('!new:x')
  })

  it('goes to an encrypted one before any other, whatever is newer, but first of all where they are', async () => {
    const plain = chat('!plain:x', 9, {encrypted: false})
    for (const rooms of [[plain, newer], [newer, plain]]) {
      expect(await go(rooms, {})).toEqual(isNew)
      expect((await go(rooms, {'!new:x': invited})).roomId, 'they’d read nothing there').toBe('!plain:x')
      expect(await go(rooms, {'!new:x': invited, '!plain:x': invited})).toEqual(isNew)
      expect(await go(rooms, {}, {offline: true}), 'by what the engine’s list says').toEqual(isNew)
      expect((await go(rooms, {'!new:x': left})).roomId, 'the only one that they’re in').toBe('!plain:x')
    }
    const justJoined = chat('!new:x', 3, {is_direct: false, direct_targets: [], encrypted: null})
    expect(await go([plain, justJoined], {}, {direct: {[BEA]: ['!plain:x', '!new:x']}}), 'one that was joined a moment ago').toEqual(isNew)
  })

  it('takes a room for theirs without asking who’s in it only if the engine lists it as direct', async () => {
    const group = chat('!group:x', 9, {is_direct: false, direct_targets: []})
    const direct = {[BEA]: ['!group:x']}
    expect((await go([old, group], {'!old:x': left}, {direct, stateOf: {'!group:x': 'fails'}})).roomId).toBe('!old:x')
    expect(await go([old, newer], {'!old:x': {[BEA]: 'join', '@c:x': 'join'}}, {stateOf: {'!old:x': 'fails'}}), 'and rather one where that’s known').toEqual(isNew)
  })

  it('doesn’t wait for a room whose state never comes', async () => {
    vi.useFakeTimers()
    try {
      const going = go([old, newer], {}, {stateOf: {'!old:x': 'never comes'}})
      await vi.advanceTimersByTimeAsync(10_000)
      expect(await Promise.race([going, 'still waiting'])).toEqual(isNew)
    } finally {
      vi.useRealTimers()
    }
  })

  it('asks about each room only once', async () => {
    const all = Array.from({length: 50}, (_, i) => chat(`!${i}:x`, i))
    const {direct, fullState} = setUp(all, Object.fromEntries(all.map(({room_id}) => [room_id, left])))
    expect(await direct(BEA)).toBe('!0:x')
    expect(fullState).toHaveBeenCalledTimes(50)
  })

  it('accepts what they offer rather than wait for them, or lead to a chat that’s closed, that they can’t come back to, or with others in it', async () => {
    const offer = chat('!offer:x', 0, {state: 'invited'})
    for (const [room, is] of [[{is_tombstoned: true}, {}], [{}, banned], [{}, {[BEA]: 'join', '@c:x': 'join'}], [{}, invited]] as const) {
      expect(await go([chat('!old:x', 5, room), offer], {'!old:x': is}, {invitedBy: {'!offer:x': BEA}})).toEqual({...isNew, roomId: '!offer:x'})
    }
    expect((await go([old, offer], {}, {invitedBy: {'!offer:x': BEA}})).roomId, 'not if they’re there').toBe('!old:x')
  })

  it('makes one chat for two taps, also when the second finds out more slowly', async () => {
    const {direct, createDm, fullState} = setUp([old], {'!old:x': banned})
    const answer = fullState.getMockImplementation()!
    let isSlow = false
    fullState.mockImplementation(async of => {
      if (isSlow) await new Promise(resolve => setTimeout(resolve))
      return answer(of)
    })
    const first = direct(BEA)
    isSlow = true
    await Promise.all([first, direct(BEA)])
    expect(createDm).toHaveBeenCalledTimes(1)
  })

  it('says where the engine would ask to verify them, which goes by nothing of that', async () => {
    const {asEngine, invite} = setUp([old, newer], {'!old:x': left})
    expect(await asEngine(BEA)).toBe('!old:x')
    expect(invite).toHaveBeenCalledExactlyOnceWith({room_id: '!old:x', user_id: BEA})
  })
})

describe('after writing to somebody for the first time failed', () => {
  const [ANN, CLEO] = ['@a:x', '@c:x']
  type State = Record<string, unknown>[]
  const begun = (content: object, sender = '@me:x') => ({type: 'm.room.create', event_id: '$made', state_key: '', sender, origin_server_ts: Date.now(), content})
  const byCreator = (...ids: string[]) => [begun({additional_creators: ids})]
  /** As rooms were before version 12. */
  const byPower = (id: string) => [begun({}), {type: 'm.room.power_levels', state_key: '', content: {users: {'@me:x': 100, [id]: 100}}}]
  const encryption = {type: 'm.room.encryption', state_key: ''}
  /** The server makes the room, and then can't invite. */
  const setUp = (made: (id: string) => State = id => byCreator(id)) => {
    const known = [{room_id: '!old:x', name: 'Empty Room', state: 'joined', is_direct: false, direct_targets: [] as string[]}]
    const states = new Map<string, State>()
    const add = (state: State) => {
      const room_id = `!${known.length}:x`
      known.push({room_id, name: 'Empty Room', state: 'joined', is_direct: false, direct_targets: []}) // so the engine calls it
      states.set(room_id, [...state, encryption, membership('@me:x', 'join')])
    }
    const createDm = vi.fn(async ({user_id: id}: {user_id: string}) => {
      const old = known.find(({direct_targets}) => direct_targets.includes(id))
      if (old) return old.room_id
      add(made(id))
      throw new Error('their server doesn’t answer')
    })
    const sendEvent = vi.fn(async ({room_id, state_key: id}: {room_id: string; state_key: string}) => void states.get(room_id)!.push(membership(id, 'invite')))
    const setDirect = vi.fn(async ({room_id, user_id}: {room_id: string; user_id: string}) => {
      if (!states.get(room_id)!.some(({state_key: id}) => id === user_id)) throw new Error('denied')
      Object.assign(known.find(room => room.room_id === room_id)!, {is_direct: true, direct_targets: [user_id]})
    })
    const fullState = vi.fn(async ({room_id}: {room_id: string}) => states.get(room_id))
    const rpc = {rooms: {createDm}, account: {data, setDirect}, room_state: {fullState, sendEvent}, timeline}
    const {direct} = joiningIn({engine: {rpc}, userId: '@me:x', rooms: () => known})
    return {direct, createDm, sendEvent, setDirect, fullState, known, add, states}
  }

  it.each([['now', byCreator], ['in older rooms', byPower]])('goes on with the chat that’s there, as it’s made %s, and invites them again', async (_, made) => {
    const {direct, sendEvent, setDirect, fullState, known} = setUp(made)
    await expect(direct(BEA)).rejects.toThrow('doesn’t answer')
    sendEvent.mockRejectedValueOnce(new Error('still doesn’t answer'))
    await expect(direct(BEA)).rejects.toThrow('still')
    expect(await direct(BEA)).toBe('!1:x')
    expect(await direct(BEA), 'as any other chat from then on').toBe('!1:x')
    expect(sendEvent).toHaveBeenLastCalledWith({room_id: '!1:x', event_type: 'm.room.member', state_key: BEA, content: {membership: 'invite', is_direct: true}})
    expect(setDirect).toHaveBeenCalledExactlyOnceWith({room_id: '!1:x', direct: true, user_id: BEA})
    expect(known.map(({room_id}) => room_id)).toEqual(['!old:x', '!1:x'])
    expect(fullState, 'which can be megabytes').not.toHaveBeenCalledWith({room_id: '!old:x'})
  })

  it('doesn’t invite somebody again who is invited, because only the answer got lost', async () => {
    const {direct, sendEvent, states} = setUp()
    await expect(direct(BEA)).rejects.toThrow()
    states.get('!1:x')!.push(membership(BEA, 'invite'))
    expect(await direct(BEA)).toBe('!1:x')
    expect(sendEvent).not.toHaveBeenCalled()
  })

  it.each([
    ['somebody else', [begun({additional_creators: [CLEO]})]],
    ['somebody else, in older rooms', byPower(CLEO)],
    ['others too', byCreator(BEA, CLEO)],
    ['a group', [...byCreator(BEA), {type: 'm.room.name', state_key: '', content: {name: 'Holiday'}}]],
    ['others who are in it', [...byCreator(BEA), membership(CLEO, 'join')]],
    ['nobody that it says', [begun({})]],
    ['them, but by somebody else', [begun({additional_creators: [BEA]}, CLEO)]],
  ])('doesn’t take what was made meanwhile for %s', async (_, state) => {
    const {direct, createDm, add} = setUp()
    createDm.mockRejectedValueOnce(new Error('no connection'))
    await expect(direct(BEA)).rejects.toThrow('no connection')
    add(state)
    await expect(direct(BEA)).rejects.toThrow('doesn’t answer')
    expect(await direct(BEA)).toBe('!2:x')
  })

  it('goes to the chat that they began meanwhile', async () => {
    const {direct, sendEvent, known, add, states} = setUp()
    await expect(direct(BEA)).rejects.toThrow()
    add([begun({}, BEA), membership(BEA, 'join')])
    Object.assign(known.at(-1)!, {is_direct: true, direct_targets: [BEA]})
    expect(await direct(BEA)).toBe('!2:x')
    expect([sendEvent.mock.calls.length, states.size]).toEqual([0, 2])
  })

  it('writes to others as ever', async () => {
    const {direct, fullState, known, add} = setUp()
    add([membership(ANN, 'join')])
    Object.assign(known.at(-1)!, {is_direct: true, direct_targets: [ANN]})
    await expect(direct(BEA)).rejects.toThrow()
    expect(await direct(ANN)).toBe('!1:x')
    await expect(direct(CLEO)).rejects.toThrow()
    expect(fullState.mock.calls).toEqual([[{room_id: '!1:x'}]])
  })
})

it('makes no second group after one of them couldn’t be invited, and invites who was left out', async () => {
  const known = [{room_id: '!old:x', name: 'Holiday', state: 'joined'}]
  const create = vi.fn(async () => {
    known.push({room_id: '!new:x', name: 'Holiday', state: 'joined'})
    throw new Error('their server doesn’t answer')
  })
  const invite = vi.fn(async () => null)
  const stateOf = (id: string) => [named, {type: 'm.room.create', event_id: '$made', state_key: '', sender: '@me:x', origin_server_ts: id === '!old:x' ? 1 : Date.now()}, {type: 'm.room.encryption', state_key: ''}, membership('@me:x', 'join'), membership(BEA, 'invite')]
  const {group} = joiningIn({engine: {rpc: {rooms: {create, invite}, room_state: {fullState: async ({room_id: id}: {room_id: string}) => stateOf(id)}, timeline}}, userId: '@me:x', rooms: () => known})
  const holiday = {name: 'Holiday', people: [BEA, '@c:x'], encrypted: true}
  await expect(group(holiday)).rejects.toThrow('doesn’t answer')
  expect(await group(holiday)).toBe('!new:x')
  expect(invite).toHaveBeenCalledExactlyOnceWith({room_id: '!new:x', user_id: '@c:x'})
  expect(create).toHaveBeenCalledOnce()
  await expect(group(holiday), 'after that it’s another group').rejects.toThrow()
  expect(create).toHaveBeenCalledTimes(2)
})

describe('after making a group failed', () => {
  const HOUR = 3_600_000
  const setUp = (known: object[]) => {
    vi.useFakeTimers({toFake: ['Date'], now: 100 * HOUR})
    const made = new Map<string, number>()
    const add = (id: string, at = Date.now()) => {
      made.set(id, at)
      known.push({room_id: id, name: 'Holiday', state: 'joined'})
    }
    const create = vi.fn(async () => { throw new Error('no connection') })
    const invite = vi.fn(async () => null)
    const fullState = async ({room_id}: {room_id: string}) => [named, {type: 'm.room.create', event_id: '$made', state_key: '', sender: '@me:x', origin_server_ts: made.get(room_id)}, membership('@me:x', 'join')]
    const {group} = joiningIn({engine: {rpc: {rooms: {create, invite}, room_state: {fullState}, timeline}}, userId: '@me:x', rooms: () => known})
    return {add, invite, press: () => group({name: 'Holiday', people: [BEA], encrypted: false})}
  }
  afterEach(() => void vi.useRealTimers())

  it('never takes a direct chat or a group of another name for it', async () => {
    const known: object[] = []
    const {add, invite, press} = setUp(known)
    await expect(press()).rejects.toThrow()
    add('!direct:x')
    Object.assign(known[0], {is_direct: true})
    add('!other:x')
    Object.assign(known[1], {name: 'Work'})
    await expect(press()).rejects.toThrow()
    expect(invite).not.toHaveBeenCalled()
  })

  it('doesn’t take an old group for that one, which the list of rooms didn’t have yet', async () => {
    const {add, invite, press} = setUp([])
    await expect(press()).rejects.toThrow()
    add('!old:x', HOUR)
    await expect(press()).rejects.toThrow()
    expect(invite).not.toHaveBeenCalled()
  })

  it('doesn’t take one for it that was made in another app later, however often it’s tried again', async () => {
    const {add, invite, press} = setUp([])
    await expect(press()).rejects.toThrow()
    vi.setSystemTime(110 * HOUR)
    add('!elsewhere:x')
    vi.setSystemTime(120 * HOUR)
    await expect(press()).rejects.toThrow()
    await expect(press()).rejects.toThrow()
    expect(invite).not.toHaveBeenCalled()
  })

  it('goes on with it although the clocks of the server and the device differ a little', async () => {
    const {add, press} = setUp([])
    await expect(press()).rejects.toThrow()
    add('!new:x', Date.now() - 30_000)
    expect(await press()).toBe('!new:x')
  })
})

it('makes another group when somebody was left out after the first try, because they’re in that one already', async () => {
  const known: object[] = []
  const create = vi.fn(async () => {
    known.push({room_id: `!${create.mock.calls.length}:x`, name: 'Holiday', state: 'joined'})
    if (create.mock.calls.length === 1) throw new Error('their server doesn’t answer')
    return '!2:x'
  })
  const state = [named, {type: 'm.room.create', event_id: '$made', state_key: '', sender: '@me:x', origin_server_ts: Date.now()}, membership('@me:x', 'join'), membership(BEA, 'invite')]
  const {group} = joiningIn({engine: {rpc: {rooms: {create, invite: async () => null}, room_state: {fullState: async () => state}}}, userId: '@me:x', rooms: () => known})
  await expect(group({name: 'Holiday', people: [BEA, '@c:x'], encrypted: false})).rejects.toThrow('doesn’t answer')
  expect(await group({name: 'Holiday', people: ['@c:x'], encrypted: false})).toBe('!2:x')
})

it('says in plain words that a room doesn’t let someone in, and passes on what else went wrong', async () => {
  const joinWith = (error: Error) => joiningIn({engine: {rpc: {room_state: {eventsRaw: async () => []}, rooms: {join: () => Promise.reject(error)}}}, userId: '@me:x', rooms: () => []}).join({address: '!r:x', via: []})
  await expect(joinWith(refusal(403))).rejects.toThrow('You may need an invitation')
  await expect(joinWith(new Error('offline'))).rejects.toThrow('offline')
})

it('asks to verify somebody where they’ve invited this person, also before the engine has said which rooms there are', async () => {
  const rooms: object[] = []
  let list = () => {}
  const createDm = vi.fn(async () => '!new:x')
  const rpc = {rooms: {createDm}, account: {data, inviteTriage: async () => [{room_id: '!theirs:x', inviter: BEA}]}, room_state: {fullState: async () => [membership(BEA, 'join')]}}
  const asked = joiningIn({engine: {rpc}, userId: '@me:x', rooms: () => rooms, listed: new Promise<void>(resolve => { list = resolve })}).asEngine(BEA)
  rooms.push({room_id: '!theirs:x', state: 'invited', room_kind: 'text', is_direct: true, direct_targets: []})
  list()
  expect(await asked).toBe('!theirs:x')
  expect(createDm).not.toHaveBeenCalled()
})

describe('right after achat was opened or cut off, while its list of rooms may lack something', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())
  const setUp = (known: object[] = [], hers = 'join') => {
    const rooms = [...known]
    const now = {isLive: false, hers}
    const createDm = vi.fn(async () => '!new:x')
    const rpc = {rooms: {createDm}, account: {data, inviteTriage: async () => [{room_id: '!theirs:x', inviter: BEA}]}, members: {member: async () => null}, room_state: {fullState: async () => [membership('@me:x', 'join'), membership(BEA, now.hers)]}}
    const {direct} = joiningIn({engine: {rpc}, userId: '@me:x', rooms: () => rooms}, undefined, {isLive: () => now.isLive})
    let roomId: string | null = null
    void direct(BEA).then(id => { roomId = id })
    return {rooms, now, createDm, found: async (ms: number) => {
      await vi.advanceTimersByTimeAsync(ms)
      return roomId
    }}
  }
  const chat = {room_id: '!ours:x', state: 'joined', is_direct: true, direct_targets: [BEA]}

  it.each([
    ['an invitation', '!theirs:x', {room_id: '!theirs:x', state: 'invited', room_kind: 'text', is_direct: true, direct_targets: []}],
    ['a chat', '!ours:x', chat],
  ])('waits for news before it makes a new one, and leads to %s that comes with it', async (_, id, room) => {
    const {rooms, now, createDm, found} = setUp()
    expect(await found(1000)).toBeNull()
    rooms.push(room)
    now.isLive = true
    expect(await found(500)).toBe(id)
    expect(createDm).not.toHaveBeenCalled()
  })

  it('asks anew then who’s in the chats there were, because she may have come back', async () => {
    const {now, createDm, found} = setUp([chat], 'leave')
    expect(await found(1000)).toBeNull()
    Object.assign(now, {hers: 'join', isLive: true})
    expect(await found(500)).toBe('!ours:x')
    expect(createDm).not.toHaveBeenCalled()
  })

  it('makes one after a while if nothing comes', async () => {
    const {createDm, found} = setUp()
    await found(3000)
    expect(createDm).not.toHaveBeenCalled()
    expect(await found(3000)).toBe('!new:x')
  })

  it('leads at once to a chat that’s in the list', async () => expect(await setUp([chat]).found(1)).toBe('!ours:x'))
})

describe('leaving', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())
  const done = async () => null
  const broken = async () => { throw new Error('broken') }
  const refused = async () => { throw refusal(403) }
  interface Given {
    state?: string
    /** How the server answers. */
    kick?: () => Promise<null>
    /** Whether a sync says that it's gone. */
    isHeard?: boolean
    /** Whether somebody asks this person back at once, as a bridge may. */
    isAskedBack?: boolean
    predecessor?: () => Promise<unknown>
    eventsRaw?: () => Promise<object[]>
  }
  const leave = async ({state = 'invited', kick = done, isHeard = false, isAskedBack = false, predecessor = done, eventsRaw = async () => [{type: 'm.room.create'}]}: Given) => {
    let rooms = [{room_id: '!r:x', state}]
    if (isHeard) setTimeout(() => { rooms = [] }, 1000)
    const [inEngine, atServer] = [vi.fn(done), vi.fn(async () => {
      if (isAskedBack) rooms = [{room_id: '!r:x', state: 'invited'}]
      return kick()
    })]
    const rpc = {rooms: {leave: inEngine, open: async () => ({predecessor: await predecessor()})}, members: {kick: atServer}, room_state: {eventsRaw}}
    const leaving = joiningIn({engine: {rpc}, userId: '@me:x', rooms: () => rooms}).leave('!r:x').then(() => 'done', ({message}: Error) => (!message.startsWith('This invitation is gone already') ? 'failed' : message.endsWith('Try again in a moment.') ? 'said to try again' : 'said that it’s gone'))
    await vi.runAllTimersAsync()
    expect(atServer).toHaveBeenCalledExactlyOnceWith({room_id: '!r:x', user_id: '@me:x'})
    return [await leaving, inEngine.mock.calls.length ? 'also in the engine' : 'only at the server']
  }

  it('takes an invitation out of the engine if no sync does', async () => {
    expect(await leave({})).toEqual(['done', 'also in the engine'])
    expect(await leave({kick: refused}), 'gone already').toEqual(['done', 'also in the engine'])
    const slowly = () => new Promise(resolve => { setTimeout(resolve, 20_000, null) })
    expect(await leave({kick: refused, predecessor: slowly}), 'also on a slow connection').toEqual(['done', 'also in the engine'])
  })
  it('leaves it to the sync otherwise, because the engine would forget the room as well', async () => {
    expect(await leave({isHeard: true})).toEqual(['done', 'only at the server'])
  })
  it('is done as soon as the engine has said that it’s safe', async () => {
    const isDone = vi.fn()
    const rpc = {rooms: {open: async () => ({predecessor: null}), leave: done}, members: {kick: refused}, room_state: {eventsRaw: async () => [{type: 'm.room.create'}]}}
    void joiningIn({engine: {rpc}, userId: '@me:x', rooms: () => [{room_id: '!r:x', state: 'invited'}]}).leave('!r:x').then(isDone)
    await vi.advanceTimersByTimeAsync(1000)
    expect(isDone).toHaveBeenCalledOnce()
  })
  it('says to try again if the engine couldn’t take it out', async () => {
    const rpc = {rooms: {open: async () => ({predecessor: null}), leave: broken}, members: {kick: refused}, room_state: {eventsRaw: async () => [{type: 'm.room.create'}]}}
    const leaving = joiningIn({engine: {rpc}, userId: '@me:x', rooms: () => [{room_id: '!r:x', state: 'invited'}]}).leave('!r:x')
    const failure = expect(leaving).rejects.toThrow('Try again in a moment.')
    await vi.runAllTimersAsync()
    await failure
  })
  it('stays in a room that was accepted while the no was still under way, but not when they decline it again later', async () => {
    const opened = Promise.withResolvers<{predecessor: null}>()
    const inEngine = vi.fn(done)
    const rpc = {rooms: {open: () => opened.promise, leave: inEngine, join: async () => '!r:x'}, members: {kick: refused}, room_state: {eventsRaw: async () => [{type: 'm.room.create'}]}, account: {data: async () => ({})}}
    const joining = joiningIn({engine: {rpc}, userId: '@me:x', rooms: () => [{room_id: '!r:x', state: 'invited'}]})
    const leaving = joining.leave('!r:x')
    await vi.advanceTimersByTimeAsync(100)
    void joining.join({address: '!r:x', via: []})
    await vi.advanceTimersByTimeAsync(100)
    opened.resolve({predecessor: null})
    await vi.runAllTimersAsync()
    await leaving
    expect(inEngine).not.toHaveBeenCalled()
    void joining.leave('!r:x')
    await vi.runAllTimersAsync()
    expect(inEngine).toHaveBeenCalledOnce()
  })
  it('is done once a sync takes it out, however long the engine still takes', async () => {
    let rooms = [{room_id: '!r:x', state: 'invited'}]
    setTimeout(() => { rooms = [] }, 8000)
    const rpc = {rooms: {open: () => new Promise(() => {})}, members: {kick: done}, room_state: {eventsRaw: async () => [{type: 'm.room.create'}]}}
    const isDone = vi.fn()
    void joiningIn({engine: {rpc}, userId: '@me:x', rooms: () => rooms}).leave('!r:x').then(isDone)
    await vi.advanceTimersByTimeAsync(8500)
    expect(isDone).toHaveBeenCalledOnce()
  })
  it('says so if the server can’t be asked', async () => {
    expect(await leave({kick: broken})).toEqual(['failed', 'only at the server'])
  })
  it.each<[string, Given, string]>([
    ['it claims to replace another room', {predecessor: async () => ({room_id: '!other:x', via: []})}, 'said that it’s gone'],
    ['the engine can’t say', {predecessor: broken}, 'said to try again'],
    ['the engine hasn’t heard yet', {eventsRaw: async () => []}, 'said to try again'],
    ['its store can’t be read', {eventsRaw: broken}, 'said to try again'],
  ])('leaves no other room if %s', async (_, given, said) => {
    expect(await leave(given)).toEqual(['done', 'only at the server'])
    expect(await leave({...given, kick: refused}), 'in words that a person can use').toEqual([said, 'only at the server'])
  })
  it('never does that with a room this person is in', async () => {
    expect(await leave({state: 'joined'})).toEqual(['done', 'only at the server'])
    expect(await leave({state: 'joined', kick: refused})).toEqual(['failed', 'only at the server'])
    expect(await leave({state: 'joined', isAskedBack: true})).toEqual(['done', 'only at the server'])
  })
})
