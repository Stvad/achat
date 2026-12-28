import {expect, it} from 'vitest'
import type {ChatCore} from './core'
import {EngineError} from '@/engine/engine'
import {refusal} from './engine.testing'
import {createJoining} from './joining'
import {createPeople} from './people'

const [WRONG, HERE] = ['@nmae:example.org', '@nmae:x']
const core = (rpc: object) => ({engine: {rpc}, userId: '@me:x', rooms: () => []}) as unknown as ChatCore
const lookUp = (id: string, userProfile: () => Promise<unknown>) => createPeople(core({account: {userProfile}})).lookUp(id)
const fails = (error: Error) => async () => { throw error }
const failure = (code: string, status: number | null, errcode: string | null) => new EngineError('rooms.create_dm', JSON.stringify({code, report: {frames: [], http: {status, errcode}}}))
const OFFLINE = failure('unavailable', null, null)
const NO_ANSWER = 'No answer came from the server. Check your connection, or try again later.'

it('gives somebody who’s there', async () => {
  expect(await lookUp(WRONG, async () => ({user_id: WRONG, display_name: 'Kim', avatar_url: null}))).toEqual({id: WRONG, name: 'Kim', me: false, picture: null})
})

it.each([
  ['on this server', HERE, refusal(404, 'M_UNKNOWN')],
  ['on another', WRONG, refusal(404, 'M_NOT_FOUND')],
])('says that there’s nobody if their server says so: %s', async (_, id, error) => {
  expect(await lookUp(id, fails(error))).toBeNull()
})

it.each([
  ['somebody here has no name and no picture', HERE, refusal(404, 'M_NOT_FOUND'), 'The server x doesn’t say'],
  ['something in front of their server answers', WRONG, refusal(404, 'M_UNKNOWN'), 'The server example.org doesn’t say'],
  ['their server doesn’t answer', WRONG, refusal(502), 'The server example.org doesn’t say'],
  ['their server doesn’t tell', WRONG, refusal(403), 'The server example.org doesn’t say'],
  ['a hotel’s network answers instead', WRONG, refusal(404, null), NO_ANSWER],
  ['there’s no connection', WRONG, OFFLINE, NO_ANSWER],
])('leaves it open whether there’s somebody, and says why, if %s', async (_, id, error, words) => {
  await expect(lookUp(id, fails(error))).rejects.toThrow(words)
})

it.each([
  ['nobody is there', refusal(404, 'M_NOT_FOUND'), 'Nobody has the address @nmae:example.org. Check the spelling.'],
  ['it isn’t sure that nobody is there', refusal(404, 'M_UNKNOWN'), 'The server example.org doesn’t know @nmae:example.org, so they couldn’t be invited. Check the spelling, or try again later.'],
  ['their server doesn’t answer', refusal(502), 'The server example.org doesn’t answer, so @nmae:example.org couldn’t be invited. Check the spelling, or try again later.'],
  ['they may not be invited', refusal(403), 'The server doesn’t let you invite @nmae:example.org.'],
  ['they’re banned', failure('denied', 403, 'M_BAD_STATE'), '@nmae:example.org is banned here. Allow them back first.'],
  ['their server is too old', failure('failed', 400, 'M_UNSUPPORTED_ROOM_VERSION'), 'The server example.org is too old for this chat, so @nmae:example.org couldn’t be invited.'],
  ['there’s no connection', OFFLINE, NO_ANSWER],
  ['something answers that isn’t the server', refusal(403, null), NO_ANSWER],
  ['something before the server fails', refusal(502, null), '@nmae:example.org couldn’t be invited. Try again in a moment.'],
  ['it’s anything else', new EngineError('rooms.create_dm', '{"code":"failed"}'), '@nmae:example.org couldn’t be invited. Try again in a moment.'],
])('says for people why somebody can’t be invited: %s', async (_, error, words) => {
  const account = {data: async () => null, inviteTriage: async () => []}
  const {direct, asEngine} = createJoining(core({account, rooms: {createDm: fails(error)}}))
  await expect(direct(WRONG)).rejects.toThrow(words)
  await expect(asEngine(WRONG)).rejects.toThrow(words)
  await expect(createPeople(core({rooms: {invite: fails(error)}})).invite('!r', WRONG)).rejects.toThrow(words)
})

it('doesn’t say whom of several it is, because the server doesn’t', async () => {
  const group = (error: Error, ...people: string[]) => createJoining(core({rooms: {create: fails(error)}})).group({name: 'Film night', people, encrypted: true})
  await expect(group(refusal(502), WRONG)).rejects.toThrow('The server example.org doesn’t answer')
  await expect(group(refusal(502), WRONG, '@kim:example.net')).rejects.toThrow('The server of somebody you chose doesn’t answer, so they couldn’t be invited. Check the spelling, leave them out, or try again later.')
  await expect(group(refusal(403)), 'nobody was to be invited').rejects.toThrow('The group couldn’t be made. Try again in a moment.')
})
