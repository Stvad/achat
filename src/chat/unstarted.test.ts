import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {refusal} from './engine.testing'
import {forgetUnstarted} from './unstarted'
import {BEA, CALL_SLOTS, CLEO, close, createServer, ME, MINUTE, open, UNREADABLE, wait} from './unstarted.testing'

beforeEach(() => {
  localStorage.clear()
  vi.useFakeTimers({now: Date.UTC(2026, 11, 28)})
})
afterEach(() => {
  close()
  vi.useRealTimers()
})

const holiday = {name: 'Holiday', people: [BEA], encrypted: true}
const starting = [
  ['a chat', (chat: ReturnType<typeof open>) => chat.direct(BEA)],
  ['a group', (chat: ReturnType<typeof open>) => chat.group(holiday)],
] as const

describe.each(starting)('%s that couldn’t be started', (_, start) => {
  const fail = async () => {
    const world = createServer()
    const chat = open(world)
    await expect(start(chat)).rejects.toThrow('doesn’t answer')
    return {...world, chat}
  }

  it('isn’t in the list, and is left after a while', async () => {
    const {chat, server} = await fail()
    expect(await chat.rooms()).toEqual([])
    await wait(9)
    expect(server.left).toEqual([])
    await wait(2)
    expect(server.left).toEqual([server.rooms[0].id])
    expect(await chat.rooms()).toEqual([])
  })

  it('goes on in the same room when it’s tried again, which is in the list from then on', async () => {
    const {chat, server, rpc} = await fail()
    await chat.rooms()
    await wait(6)
    await expect(start(chat)).rejects.toThrow('doesn’t answer')
    await wait(6)
    expect(server.left, 'the time counts from the last try').toEqual([])
    server.theirs = true
    expect(await start(chat)).toBe(server.rooms[0].id)
    expect(rpc.rooms.join, 'the engine knows it already').not.toHaveBeenCalled()
    expect(await chat.rooms()).toEqual([server.rooms[0].id])
    await wait(60)
    expect(server.left).toEqual([])
    expect(server.rooms).toHaveLength(1)
  })

  it('goes on in the same room at once, before the list has it', async () => {
    const world = createServer()
    const {server, rpc} = world
    const heard = new Set<string>()
    const chat = open(world, ({id}) => heard.has(id))
    await expect(start(chat)).rejects.toThrow('doesn’t answer')
    const [{id}] = server.rooms
    server.theirs = true
    expect(await start(chat)).toBe(id)
    expect(rpc.rooms.join, 'so that the engine knows it').toHaveBeenCalledExactlyOnceWith({address: id, via: []})
    heard.add(id)
    expect(await chat.rooms()).toEqual([id])
    await wait(60)
    expect(server.left).toEqual([])
    expect(server.rooms).toHaveLength(1)
  })

  it('makes no other while the server doesn’t say which rooms there are', async () => {
    const {chat, server} = await fail()
    server.theirs = true
    server.answers = false
    await expect(start(chat)).rejects.toThrow('The server didn’t say whether this chat was begun already.')
    expect(server.rooms).toHaveLength(1)
    server.answers = true
    expect(await start(chat)).toBe(server.rooms[0].id)
  })

  it.each([
    ['refuses to say what’s in it', async () => { throw refusal(403) }],
    ['never says what’s in it', () => new Promise<never>(() => {})],
  ])('says so in plain words, and can be tried again, if the server %s', async (_, says) => {
    const {chat, server, rpc} = await fail()
    server.theirs = true
    rpc.room_state.fullState.mockImplementationOnce(says)
    const trying = expect(start(chat)).rejects.toThrow('The server didn’t say whether this chat was begun already.')
    await wait(0.5)
    await trying
    expect(await start(chat)).toBe(server.rooms[0].id)
  })

  it('isn’t gone on in if it was closed for a newer one', async () => {
    const {chat, server} = await fail()
    server.add(server.rooms[0], 'm.room.tombstone')
    server.theirs = true
    expect(await start(chat)).not.toBe(server.rooms[0].id)
  })

  it('is gone on in although the list has it without its name', async () => {
    const {chat, server} = await fail()
    server.rooms[0].name = 'Empty Room'
    server.theirs = true
    expect(await start(chat)).toBe(server.rooms[0].id)
  })

  it('is known after achat was closed, for trying again and for leaving it', async () => {
    const world = await fail()
    const {server} = world
    close()
    const again = open(world)
    expect(await again.rooms()).toEqual([])
    await expect(start(again)).rejects.toThrow()
    expect(server.rooms).toHaveLength(1)
    close()
    await wait(60)
    expect(server.left).toEqual([])
    expect(await open(world).rooms()).toEqual([])
    await wait(1)
    expect(server.left).toEqual([server.rooms[0].id])
  })

  it('is known too if achat was closed while it was being made', async () => {
    const world = createServer()
    world.server.slow = new Promise(() => {})
    void start(open(world))
    await wait(0)
    close()
    expect(world.server.rooms).toHaveLength(1)
    expect(await open(world).rooms()).toEqual([])
  })

  it('starts anew once it was left', async () => {
    const {chat, server} = await fail()
    await chat.rooms()
    await wait(11)
    server.theirs = true
    expect(await start(chat)).toBe(server.last().id)
    expect(server.rooms).toHaveLength(2)
    expect(await chat.rooms()).toEqual([server.last().id])
  })

  it('is gone on in right after a start, before the engine has said which rooms there are', async () => {
    const world = await fail()
    close()
    let isListed = false
    let list = () => {}
    const listed = new Promise<void>(resolve => { list = resolve })
    const again = open(world, () => isListed, undefined, listed)
    const trying = expect(start(again)).rejects.toThrow('doesn’t answer')
    await wait(0.01)
    isListed = true
    list()
    await trying
    expect(world.server.rooms).toHaveLength(1)
  })

  it('is gone on in too if the engine takes too long to say which rooms there are', async () => {
    const world = await fail()
    close()
    let isListed = false
    const again = open(world, () => isListed, undefined, new Promise(() => {}))
    const trying = expect(start(again)).rejects.toThrow('doesn’t answer')
    await wait(0.1)
    await trying
    expect(world.server.rooms).toHaveLength(1)
    isListed = true
    expect(await again.rooms()).toEqual([])
    await wait(11)
    expect(world.server.left).toEqual([world.server.rooms[0].id])
  })

  it('isn’t left for a while after a try that took long', async () => {
    const world = createServer()
    let answer = () => {}
    world.server.slow = new Promise<void>(resolve => { answer = resolve })
    const chat = open(world)
    const trying = start(chat).catch(() => {})
    await wait(9)
    answer()
    await trying
    await chat.rooms()
    await wait(9)
    expect(world.server.left).toEqual([])
    await wait(2)
    expect(world.server.left).toEqual([world.server.rooms[0].id])
  })

  it('isn’t left for a while after achat was closed while it was being tried again', async () => {
    const world = await fail()
    await wait(9)
    world.server.slow = new Promise(() => {})
    void start(world.chat)
    await wait(0)
    close()
    await wait(5)
    expect(await open(world).rooms()).toEqual([])
    expect(world.server.left).toEqual([])
    await wait(5)
    expect(world.server.left).toEqual([world.server.rooms[0].id])
  })

  it('isn’t in the list either if it was looked at while it was being made', async () => {
    const world = createServer()
    let answer = () => {}
    world.server.slow = new Promise<void>(resolve => { answer = resolve })
    const chat = open(world)
    const trying = start(chat).catch(() => {})
    await wait(0)
    world.rpc.timeline.timestampToEvent.mockResolvedValueOnce('$next') // the state was asked for just before that
    expect(await chat.rooms()).toHaveLength(1)
    answer()
    await trying
    await wait(1)
    expect(await chat.rooms()).toEqual([])
  })

  it('stays in the list for good once somebody has opened it, also after a restart', async () => {
    const world = await fail()
    const [{id}] = world.server.rooms
    expect(await world.chat.rooms()).toEqual([])
    world.chat.opened(id)
    expect(await world.chat.rooms()).toEqual([id])
    close()
    const again = open(world)
    expect(await again.rooms()).toEqual([id])
    await wait(60)
    expect(world.server.left).toEqual([])
    world.server.theirs = true
    expect(await start(again), 'and trying again leads there').toBe(id)
  })

  it('isn’t left while it’s being tried again', async () => {
    const {chat, server} = await fail()
    await chat.rooms()
    await wait(9)
    let answer = () => {}
    server.slow = new Promise<void>(resolve => { answer = resolve })
    server.theirs = true
    const trying = start(chat)
    await wait(60)
    expect(server.left).toEqual([])
    answer()
    expect(await trying).toBe(server.rooms[0].id)
    await wait(60)
    expect(server.left).toEqual([])
  })

  const keeps: [string, (world: Awaited<ReturnType<typeof fail>>) => unknown][] = [
    ['somebody was invited', ({server}) => server.member(server.rooms[0], CLEO, 'invite')],
    ['somebody is in it', ({server}) => server.member(server.rooms[0], CLEO, 'join')],
    ['somebody was in it', ({server}) => server.member(server.rooms[0], CLEO, 'leave')],
    ['something was written there', ({server}) => server.add(server.rooms[0], UNREADABLE, {}, null)],
    ['something was written there before anything else changed', async ({server}) => {
      server.add(server.rooms[0], UNREADABLE, {}, null)
      await wait(0.1)
      server.add(server.rooms[0], 'm.room.history_visibility')
    }],
    ['something was written there right after it was made', async ({server}) => {
      server.add(server.rooms[0], UNREADABLE, {}, null)
      await vi.advanceTimersByTimeAsync(2)
      server.add(server.rooms[0], 'm.room.history_visibility')
    }],
    ['it got a topic', ({server}) => server.add(server.rooms[0], 'm.room.topic')],
    ...CALL_SLOTS.map(([type, slot]): typeof keeps[number] => [`calls were turned off there (${type})`, ({server}) => server.add(server.rooms[0], type, {status: 'closed'}, slot)]),
    ['its last event isn’t known', ({rpc}) => void rpc.timeline.timestampToEvent.mockResolvedValue(null)],
    ['something was written that this device hasn’t heard of', ({rpc}) => void rpc.timeline.timestampToEvent.mockResolvedValue('$other')],
    ['somebody has opened it here', ({chat, server}) => chat.opened(server.rooms[0].id)],
    ['it was changed later', ({server}) => {
      vi.setSystemTime(Date.now() + 5 * MINUTE)
      server.add(server.rooms[0], 'm.room.join_rules')
    }],
  ]
  it.each(keeps)('stays in the list if %s', async (_, happens) => {
    const world = await fail()
    await happens(world)
    expect(await world.chat.rooms()).toEqual([world.server.rooms[0].id])
    await wait(60)
    expect(world.server.left).toEqual([])
  })

  it.each(keeps)('comes back to the list, and isn’t left, once %s', async (why, happens) => {
    const world = await fail()
    expect(await world.chat.rooms()).toEqual([])
    await happens(world)
    // Without news of the room it's looked at again only before it's left.
    if (!/known|device/.test(why)) expect(await world.chat.rooms()).toEqual([world.server.rooms[0].id])
    await wait(60)
    expect(world.server.left).toEqual([])
    expect(await world.chat.rooms()).toEqual([world.server.rooms[0].id])
  })

  it('is left later if the server didn’t answer', async () => {
    const {chat, server} = await fail()
    await chat.rooms()
    server.answers = false
    await wait(11)
    expect([await chat.rooms(), server.left], 'nothing was heard of it').toEqual([[], []])
    server.answers = true
    await wait(2)
    expect(server.left).toEqual([server.rooms[0].id])
  })

  it('is left later if that failed', async () => {
    const {chat, server, rpc} = await fail()
    vi.spyOn(console, 'warn').mockImplementationOnce(() => {})
    rpc.members.kick.mockRejectedValueOnce(new Error('no connection'))
    await chat.rooms()
    await wait(10)
    expect([await chat.rooms(), server.left]).toEqual([[], []])
    await wait(2)
    expect(server.left).toEqual([server.rooms[0].id])
  })

  it('can be gone on in after achat couldn’t leave it', async () => {
    const {chat, server, rpc} = await fail()
    vi.spyOn(console, 'warn').mockImplementationOnce(() => {})
    rpc.members.kick.mockRejectedValueOnce(new Error('no connection'))
    await chat.rooms()
    await wait(10)
    expect(rpc.members.kick).toHaveBeenCalledOnce()
    server.theirs = true
    expect(await start(chat)).toBe(server.rooms[0].id)
    expect(await chat.rooms()).toEqual([server.rooms[0].id])
  })

  it('is forgotten if achat wasn’t opened for a month', async () => {
    const world = await fail()
    const {server} = world
    close()
    await wait(31 * 24 * 60)
    expect(await open(world).rooms()).toEqual([server.rooms[0].id])
    expect(localStorage).toHaveLength(0)
  })

  it('isn’t gone on in while achat is leaving it, nor is it in the list', async () => {
    const {chat, server, rpc} = await fail()
    await chat.rooms()
    rpc.members.kick.mockImplementationOnce(() => new Promise(() => {}))
    await wait(11)
    server.theirs = true
    const roomId = await start(chat)
    expect(roomId).not.toBe(server.rooms[0].id)
    server.member(server.rooms[0], ME, 'leave')
    expect(await chat.rooms()).toEqual([roomId])
  })

  it('isn’t gone on in if this person left it, which the list doesn’t say yet', async () => {
    const {chat, server} = await fail()
    server.rooms[0].events = server.rooms[0].events.filter(({type}) => type !== 'm.room.member')
    server.member(server.rooms[0], ME, 'leave')
    server.theirs = true
    expect(await start(chat)).not.toBe(server.rooms[0].id)
  })

  it('comes back to the list if something happened there while the server doesn’t say what', async () => {
    const {chat, server} = await fail()
    expect(await chat.rooms()).toEqual([])
    server.answers = false
    server.member(server.rooms[0], CLEO, 'join')
    expect(await chat.rooms()).toEqual([server.rooms[0].id])
  })

  /** At the time when it would be left, with the server's word on the way that nothing has happened there. */
  const aboutToLeave = async () => {
    const world = await fail()
    await world.chat.rooms()
    await wait(9)
    let answer = () => {}
    const last = world.server.rooms[0].events.at(-1)!.event_id
    world.rpc.timeline.timestampToEvent.mockImplementationOnce(() => new Promise(resolve => { answer = () => resolve(last) }))
    await wait(1)
    return {...world, answer: async () => {
      answer()
      await wait(0)
    }}
  }
  it('isn’t left if something happens there right then', async () => {
    const {server, answer} = await aboutToLeave()
    server.add(server.rooms[0], UNREADABLE, {}, null)
    await answer()
    expect(server.left).toEqual([])
  })

  it('isn’t left if somebody opens it right then', async () => {
    const {chat, server, answer} = await aboutToLeave()
    chat.opened(server.rooms[0].id)
    await answer()
    expect(server.left).toEqual([])
  })

  it('isn’t left by an achat that was closed', async () => {
    const {server, answer} = await aboutToLeave()
    close()
    await answer()
    expect(server.left).toEqual([])
  })

  it('is left right then if nothing happens', async () => {
    const {server, answer} = await aboutToLeave()
    expect(server.left).toEqual([])
    await answer()
    expect(server.left).toEqual([server.rooms[0].id])
  })

  it('stays in the list until the server answers', async () => {
    const {chat, server} = await fail()
    server.answers = false
    expect(await chat.rooms()).toEqual([server.rooms[0].id])
    server.answers = true
    await wait(2)
    expect(await chat.rooms()).toEqual([])
  })

  it('is started anew, and stays, if the server can’t say what the last event was', async () => {
    const {chat, server, rpc} = await fail()
    rpc.timeline.timestampToEvent.mockRejectedValue(refusal(404, 'M_UNRECOGNIZED'))
    server.theirs = true
    const roomId = await start(chat)
    expect(roomId).not.toBe(server.rooms[0].id)
    expect(await chat.rooms()).toEqual([server.rooms[0].id, roomId])
  })

  it('is started anew if it has been used since, because whoever comes can read what’s there', async () => {
    const {chat, server} = await fail()
    server.add(server.rooms[0], UNREADABLE, {}, null)
    server.theirs = true
    expect(await start(chat)).toBe(server.last().id)
    expect(server.rooms).toHaveLength(2)
  })

  it('is started anew too if something about a person changed after that', async () => {
    const {chat, server} = await fail()
    await wait(3)
    server.add(server.rooms[0], UNREADABLE, {}, null)
    await wait(3)
    server.member(server.rooms[0], ME, 'join') // with a new name, say
    server.theirs = true
    expect(await start(chat)).toBe(server.last().id)
    expect(server.rooms).toHaveLength(2)
  })

  it('isn’t noted again by a try that ends after signing out', async () => {
    const world = createServer()
    const {server} = world
    let answer = () => {}
    server.slow = new Promise<void>(resolve => { answer = resolve })
    const trying = start(open(world)).catch(() => {})
    await wait(0)
    expect(localStorage).toHaveLength(1)
    await forgetUnstarted()
    answer()
    await trying
    expect(localStorage).toHaveLength(0)
  })

  it('is forgotten when signing out', async () => {
    const world = await fail()
    const {server} = world
    close()
    await forgetUnstarted()
    expect(localStorage).toHaveLength(0)
    expect(await open(world).rooms()).toEqual([server.rooms[0].id])
  })
})

describe('a chat that was begun, though achat never heard so', () => {
  const lose = async () => {
    const world = createServer()
    const {server, rpc} = world
    server.theirs = true
    const make = rpc.rooms.createDm.getMockImplementation()!
    rpc.rooms.createDm.mockImplementationOnce(async given => {
      await make(given)
      throw new Error('no connection')
    })
    const chat = open(world)
    await expect(chat.direct(BEA)).rejects.toThrow('no connection')
    return {...world, chat, begun: server.rooms[0]}
  }

  it.each(['invite', 'join'])('is gone on in although something was written there, if their membership is “%s”', async membership => {
    const {chat, server, begun} = await lose()
    server.member(begun, BEA, membership)
    server.add(begun, UNREADABLE, {}, null, BEA)
    expect(await chat.direct(BEA)).toBe(begun.id)
    expect(server.rooms).toHaveLength(1)
  })

  it('isn’t gone on in if they have declined', async () => {
    const {chat, server, begun} = await lose()
    await wait(0.1)
    server.member(begun, BEA, 'leave')
    expect(await chat.direct(BEA)).not.toBe(begun.id)
  })

  it('isn’t gone on in if they are banned there', async () => {
    const {chat, server, begun} = await lose()
    server.member(begun, BEA, 'ban')
    expect(await chat.direct(BEA)).not.toBe(begun.id)
  })

  it('isn’t gone on in if somebody else is there', async () => {
    const {chat, server, begun} = await lose()
    server.member(begun, CLEO, 'join')
    expect(await chat.direct(BEA)).not.toBe(begun.id)
  })

  it('goes before a room to which they were never invited', async () => {
    const world = createServer()
    const {server} = world
    const heard = new Set<string>()
    const chat = open(world, ({id}) => heard.has(id))
    await expect(chat.direct(BEA)).rejects.toThrow('doesn’t answer')
    // The first was in use when it was tried again.
    server.add(server.rooms[0], UNREADABLE, {}, null)
    server.theirs = true
    const second = await chat.direct(BEA)
    server.rooms[0].events.pop()
    expect(second).toBe(server.rooms[1].id)
    expect(await chat.direct(BEA)).toBe(second)
  })
})

it('finds the chat with somebody again that the engine couldn’t list as one with them, also after a restart', async () => {
  const world = createServer()
  world.server.theirs = true
  const made = await open(world).direct(BEA)
  close()
  await wait(60)
  const chat = open(world)
  expect(await chat.rooms()).toEqual([made])
  expect(await chat.direct(BEA)).toBe(made)
  expect(world.server.rooms).toHaveLength(1)
})

it('asks about no other room to find that one again, and finds it although making it took long', async () => {
  const world = createServer()
  const {server, rpc} = world
  server.theirs = true
  const make = rpc.rooms.createDm.getMockImplementation()!
  rpc.rooms.createDm.mockImplementationOnce(async given => {
    await wait(5)
    return make(given)
  })
  const chat = open(world)
  const made = await chat.direct(BEA)
  const other = server.make({name: 'Everybody'})
  rpc.room_state.fullState.mockClear()
  expect(await chat.direct(BEA)).toBe(made)
  expect(rpc.room_state.fullState).not.toHaveBeenCalledWith({room_id: other.id})
})

it('asks nothing about public rooms, which can be big', async () => {
  const world = createServer()
  const {server, rpc} = world
  const chat = open(world)
  await expect(chat.direct(BEA)).rejects.toThrow('doesn’t answer')
  const big = server.make({name: 'Everybody', isPublic: true})
  server.theirs = true
  expect(await chat.direct(BEA)).toBe(server.rooms[0].id)
  expect(rpc.room_state.fullState).not.toHaveBeenCalledWith({room_id: big.id})
})

it('leaves other rooms alone that this person is alone in', async () => {
  const world = createServer()
  const {server} = world
  const alone = [server.make({name: 'Holiday'}), server.make({name: 'Notes'}), server.make({person: BEA})]
  await wait(30)
  alone.push(server.make({name: 'Holiday'})) // just before, so only the list tells them apart
  const chat = open(world)
  await expect(chat.group(holiday)).rejects.toThrow()
  await expect(chat.direct(BEA)).rejects.toThrow()
  alone.push(server.make({name: 'Work'}), server.make({person: CLEO}), server.make({person: BEA, sender: CLEO}))
  expect(await chat.rooms()).toEqual(alone.map(({id}) => id))
  await wait(60)
  expect(server.left).toHaveLength(2)
})

it('never takes a room for one that was listed before, though its name wasn’t known yet', async () => {
  const world = createServer()
  const old = world.server.make({name: 'Holiday'})
  old.name = 'Empty Room'
  world.rpc.rooms.create.mockRejectedValueOnce(new Error('no connection'))
  const chat = open(world)
  await expect(chat.group(holiday)).rejects.toThrow()
  old.name = 'Holiday'
  expect(await chat.rooms()).toEqual([old.id])
  world.server.theirs = true
  expect(await chat.group(holiday)).not.toBe(old.id)
})

it('keeps a group that was meant to have nobody else in it, though its answer got lost', async () => {
  const world = createServer()
  world.rpc.rooms.create.mockImplementationOnce(async ({name}) => {
    world.server.make({name})
    throw new Error('no connection')
  })
  const chat = open(world)
  await expect(chat.group({...holiday, people: []})).rejects.toThrow()
  expect(await chat.rooms()).toEqual([world.server.rooms[0].id])
  await wait(60)
  expect(world.server.left).toEqual([])
  expect(await chat.group({...holiday, people: []})).toBe(world.server.rooms[0].id)
})

it.each([
  ['the group is for oneself now', [BEA], []],
  ['somebody else is in it instead', [BEA], [CLEO]],
  ['another stays', [CLEO, BEA], [CLEO]],
])('makes another group when somebody was dropped, whom the server may still be inviting: %s', async (_, people, then) => {
  const world = createServer()
  const chat = open(world)
  await expect(chat.group({...holiday, people})).rejects.toThrow()
  const roomId = await chat.group({...holiday, people: then})
  const [old] = world.server.rooms
  expect(roomId).not.toBe(old.id)
  const isLeftOver = people.length === 1
  expect(await chat.rooms()).toEqual(isLeftOver ? [roomId] : [old.id, roomId])
  await wait(60)
  expect(world.server.left).toEqual(isLeftOver ? [old.id] : [])
})

it('knows of everybody who was tried in the same room', async () => {
  const world = createServer()
  const chat = open(world)
  await expect(chat.group(holiday)).rejects.toThrow()
  await expect(chat.group({...holiday, people: [BEA, CLEO]})).rejects.toThrow()
  expect(world.server.rooms).toHaveLength(1)
  world.server.theirs = true
  expect(await chat.group(holiday)).not.toBe(world.server.rooms[0].id)
})

it('shows one again as soon as something waits to be sent there', async () => {
  const world = createServer()
  const waiting = new Map<string, object>()
  const chat = open(world, () => true, waiting)
  await expect(chat.direct(BEA)).rejects.toThrow()
  expect(await chat.rooms()).toEqual([])
  waiting.set(world.server.rooms[0].id, {event_id: null, sending: true})
  expect(await chat.rooms()).toEqual([world.server.rooms[0].id])
  await wait(60)
  expect(world.server.left).toEqual([])
})

it('tells a group for oneself, made just before, from one of the same name that failed, also when the list hears of it later', async () => {
  const world = createServer()
  const late = new Set<string>()
  const chat = open(world, ({id}) => !late.has(id))
  const alone = await chat.group({...holiday, people: []})
  late.add(alone)
  await expect(chat.group(holiday)).rejects.toThrow()
  late.clear()
  expect(await chat.rooms()).toEqual([alone])
  expect(await chat.group({...holiday, people: []}), 'the same again is another').toBe(world.server.last().id)
  expect(world.server.rooms).toHaveLength(3)
  await wait(60)
  expect(world.server.left).toEqual([world.server.rooms[1].id])
})

it('keeps a group for oneself whose answer got lost, also after trying in vain to begin the same with somebody', async () => {
  const world = createServer()
  world.rpc.rooms.create.mockImplementationOnce(async ({name}) => {
    world.server.make({name})
    throw new Error('no connection')
  })
  const late = new Set<string>()
  const chat = open(world, ({id}) => !late.has(id))
  await expect(chat.group({...holiday, people: []})).rejects.toThrow()
  late.add(world.server.last().id)
  await expect(chat.group(holiday)).rejects.toThrow()
  late.clear()
  expect(world.server.rooms).toHaveLength(1)
  expect(await chat.rooms()).toEqual([world.server.rooms[0].id])
  await wait(60)
  expect(world.server.left).toEqual([])
})

it('makes one group when it’s asked for again while the first request hangs', async () => {
  const world = createServer()
  const {server} = world
  let answer = () => {}
  server.slow = new Promise<void>(resolve => { answer = resolve })
  server.theirs = true
  const chat = open(world)
  const both = [chat.group(holiday)]
  await wait(0)
  both.push(chat.group(holiday))
  await wait(0)
  answer()
  expect(new Set(await Promise.all(both))).toEqual(new Set([server.rooms[0].id]))
  expect(server.rooms).toHaveLength(1)
})

it('never takes a group of another name for it, made elsewhere at that time, of which the list hasn’t heard', async () => {
  const world = createServer()
  const other = world.server.make({name: 'Work'})
  const chat = open(world, () => false)
  await expect(chat.group(holiday)).rejects.toThrow()
  world.server.theirs = true
  expect(await chat.group(holiday)).toBe(world.server.rooms[1].id)
  expect(world.server.rooms[0]).toBe(other)
  expect(world.server.rooms).toHaveLength(2)
})

it('tells an encrypted group from one of the same name that isn’t', async () => {
  const world = createServer()
  const chat = open(world)
  await expect(chat.group(holiday)).rejects.toThrow()
  const other = world.server.make({name: 'Holiday', encrypted: false})
  expect(await chat.rooms()).toEqual([other.id])
})

it('asks the server nothing about rooms while nothing failed', async () => {
  const world = createServer()
  world.server.theirs = true
  world.server.make({name: 'Notes'})
  const chat = open(world)
  await chat.group(holiday)
  await chat.rooms()
  expect(world.rpc.room_state.fullState).not.toHaveBeenCalled()
  expect(localStorage).toHaveLength(0)
  await chat.direct(CLEO)
  await chat.direct(BEA)
  expect(world.server.asked).toBe(0)
})

it('asks only about rooms that could be one, and once is enough for each that isn’t', async () => {
  const world = createServer()
  const {server, rpc} = world
  const chat = open(world)
  await expect(chat.direct(BEA)).rejects.toThrow()
  await expect(chat.group({...holiday, people: [CLEO, BEA]})).rejects.toThrow()
  const [, group] = server.rooms
  const busy = server.make({name: 'Everybody'})
  await chat.rooms()
  expect(rpc.room_state.fullState).not.toHaveBeenCalledWith({room_id: busy.id})
  rpc.room_state.fullState.mockClear()
  for (const room of [busy, group]) server.add(room, UNREADABLE, {}, null)
  expect(await chat.rooms()).toEqual([group.id, busy.id])
  expect(rpc.room_state.fullState).not.toHaveBeenCalled()
  server.theirs = true
  expect(await chat.group({...holiday, people: [CLEO, BEA]}), 'it has been used').not.toBe(group.id)
})

it('starts chats also on a device with no room left, and with a broken note on it', async () => {
  localStorage.setItem(`achat.unstarted ${ME} 1`, '{"from": "yesterday"}')
  localStorage.setItem(`achat.unstarted ${ME} 2`, '{')
  vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => { throw new Error('full') })
  vi.spyOn(console, 'warn').mockImplementation(() => {})
  const world = createServer()
  const chat = open(world)
  await expect(chat.direct(BEA)).rejects.toThrow('doesn’t answer')
  expect(await chat.rooms()).toEqual([])
  world.server.theirs = true
  expect(await chat.direct(BEA)).toBe(world.server.rooms[0].id)
  vi.restoreAllMocks()
})
