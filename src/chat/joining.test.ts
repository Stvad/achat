import {expect, it, vi} from 'vitest'
import type {ChatCore} from './core'
import {createJoining} from './joining'

const BEA = '@b:x'
const membership = (of: string, is: unknown) => ({type: 'm.room.member', state_key: of, content: {membership: is}})

const write = async ({server, memory}: {server: () => Promise<unknown[]>; memory: string}) => {
  const invite = vi.fn(async () => null)
  const rpc = {
    rooms: {createDm: async () => '!r:x', invite},
    members: {member: async () => ({membership: memory})},
    room_state: {fullState: server},
  }
  expect(await createJoining({engine: {rpc}, userId: '@me:x', rooms: () => []} as unknown as ChatCore).direct(BEA)).toBe('!r:x')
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
