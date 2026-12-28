import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest'
import {forgetUnstarted} from './unstarted'
import {BEA, CLEO, close, createServer, ME, MINUTE, open, wait} from './unstarted.testing'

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
    const {chat, server} = await fail()
    await chat.rooms()
    await wait(6)
    await expect(start(chat)).rejects.toThrow('doesn’t answer')
    await wait(6)
    expect(server.left, 'the time counts from the last try').toEqual([])
    server.theirs = true
    expect(await start(chat)).toBe(server.rooms[0].id)
    expect(await chat.rooms()).toEqual([server.rooms[0].id])
    await wait(60)
    expect(server.left).toEqual([])
    expect(server.rooms).toHaveLength(1)
  })

  it('is known after achat was closed, for trying again and for leaving it', async () => {
    const {server, rpc, ...world} = await fail()
    close()
    const again = open({...world, server, rpc})
    expect(await again.rooms()).toEqual([])
    await expect(start(again)).rejects.toThrow()
    expect(server.rooms).toHaveLength(1)
    close()
    await wait(60)
    expect(server.left).toEqual([])
    expect(await open({...world, server, rpc}).rooms()).toEqual([])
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

  const keeps: [string, (world: ReturnType<typeof createServer>) => void][] = [
    ['somebody was invited', ({server}) => server.member(server.rooms[0], CLEO, 'invite')],
    ['somebody is in it', ({server}) => server.member(server.rooms[0], CLEO, 'join')],
    ['somebody was in it', ({server}) => server.member(server.rooms[0], CLEO, 'leave')],
    ['something was written there', ({server}) => server.add(server.rooms[0], 'm.room.encrypted', {}, null)],
    ['it got a topic', ({server}) => server.add(server.rooms[0], 'm.room.topic')],
    ['its last event isn’t known', ({rpc}) => void rpc.timeline.timestampToEvent.mockResolvedValue(null)],
    ['something was written that this device hasn’t heard of', ({rpc}) => void rpc.timeline.timestampToEvent.mockResolvedValue('$other')],
    ['it was changed later', ({server}) => {
      vi.setSystemTime(Date.now() + 5 * MINUTE)
      server.add(server.rooms[0], 'm.room.join_rules')
    }],
  ]
  it.each(keeps)('stays in the list if %s', async (_, happens) => {
    const world = await fail()
    happens(world)
    expect(await world.chat.rooms()).toEqual([world.server.rooms[0].id])
    await wait(60)
    expect(world.server.left).toEqual([])
  })

  it.each(keeps)('comes back to the list, and isn’t left, once %s', async (why, happens) => {
    const world = await fail()
    expect(await world.chat.rooms()).toEqual([])
    happens(world)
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

  it('stays in the list until the server answers', async () => {
    const {chat, server} = await fail()
    server.answers = false
    expect(await chat.rooms()).toEqual([server.rooms[0].id])
    server.answers = true
    await wait(2)
    expect(await chat.rooms()).toEqual([])
  })

  it('is forgotten when signing out', async () => {
    const {server, ...world} = await fail()
    close()
    await forgetUnstarted()
    expect(localStorage).toHaveLength(0)
    expect(await open({...world, server}).rooms()).toEqual([server.rooms[0].id])
  })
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

it.each([true, false])('keeps a group that somebody wants for themselves after all, though it failed with others in it (heard of by then: %s)', async isHeard => {
  const world = createServer()
  const late = new Set<string>()
  const chat = open(world, ({id}) => !late.has(id))
  await expect(chat.group(holiday)).rejects.toThrow()
  if (!isHeard) late.add(world.server.rooms[0].id)
  const roomId = await chat.group({...holiday, people: []})
  expect(world.server.rooms).toHaveLength(isHeard ? 1 : 2)
  late.clear()
  expect(roomId).toBe(world.server.last().id)
  expect(await chat.rooms(), 'both, if it can’t be told which is which').toEqual(world.server.rooms.map(({id}) => id))
  await wait(60)
  expect(world.server.left).toEqual([])
})

it('shows a group that became one for oneself at once, also while another chat couldn’t be started', async () => {
  const chat = open(createServer())
  await expect(chat.group(holiday)).rejects.toThrow()
  await expect(chat.direct(BEA)).rejects.toThrow()
  expect(await chat.rooms()).toEqual([])
  const roomId = await chat.group({...holiday, people: []})
  expect(await chat.rooms()).toEqual([roomId])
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

it('leaves neither if a group for oneself was made just before one of the same name failed', async () => {
  const world = createServer()
  const late = new Set<string>()
  const chat = open(world, ({id}) => !late.has(id))
  const alone = await chat.group({...holiday, people: []})
  late.add(alone)
  await expect(chat.group(holiday)).rejects.toThrow()
  late.clear()
  expect(await chat.rooms(), 'they look the same').toEqual(world.server.rooms.map(({id}) => id))
  await wait(60)
  expect(world.server.left).toEqual([])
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
