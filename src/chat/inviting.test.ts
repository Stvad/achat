import {expect, it} from 'vitest'
import type {ChatCore} from './core'
import {EngineError} from '@/engine/engine'
import {refusal} from './engine.testing'
import {createJoining} from './joining'
import {createPeople} from './people'

const WRONG = '@nmae:example.org'
const core = (rpc: object) => ({engine: {rpc}, userId: '@me:x', rooms: () => []}) as unknown as ChatCore
const lookUp = (userProfile: () => Promise<unknown>) => createPeople(core({account: {userProfile}})).lookUp(WRONG)
const fails = (error: Error) => async () => { throw error }

it('says that there’s nobody only if a Matrix server says so', async () => {
  expect(await lookUp(async () => ({user_id: WRONG, display_name: 'Kim', avatar_url: null}))).toEqual({id: WRONG, name: 'Kim', me: false, picture: null})
  expect(await lookUp(fails(refusal(404)))).toBeNull()
  expect(await lookUp(fails(refusal(404, 'M_UNKNOWN'))), 'as Synapse says it').toBeNull()
})

it.each([
  ['their server doesn’t answer', refusal(502)],
  ['their server doesn’t tell', refusal(403)],
  ['the server doesn’t know the question', refusal(404, 'M_UNRECOGNIZED')],
  ['a hotel’s network answers instead', refusal(404, null)],
  ['the engine fails', new Error('stopped')],
])('leaves it open whether there’s somebody if %s', async (_, error) => {
  await expect(lookUp(fails(error))).rejects.toBe(error)
})

const OFFLINE = new EngineError('rooms.create_dm', JSON.stringify({code: 'unavailable', report: {frames: [], http: {status: null, errcode: null}}}))
it.each([
  ['nobody is there', refusal(404, 'M_UNKNOWN'), 'Nobody has the address @nmae:example.org. Check the spelling.'],
  ['their server doesn’t answer', refusal(502), 'The server example.org doesn’t answer, so @nmae:example.org couldn’t be invited. Check the spelling, or try again later.'],
  ['they may not be invited', refusal(403), 'The server doesn’t let you invite @nmae:example.org.'],
  ['there’s no connection', OFFLINE, 'There’s no connection to the server.'],
  ['something answers that isn’t the server', refusal(403, null), 'There’s no connection to the server.'],
  ['something before the server fails', refusal(502, null), '@nmae:example.org couldn’t be invited. Try again in a moment.'],
  ['it’s anything else', new EngineError('rooms.create_dm', '{"code":"failed"}'), '@nmae:example.org couldn’t be invited. Try again in a moment.'],
])('says for people why somebody can’t be invited: %s', async (_, error, words) => {
  const account = {data: async () => null, inviteTriage: async () => []}
  await expect(createJoining(core({account, rooms: {createDm: fails(error)}})).direct(WRONG)).rejects.toThrow(words)
  await expect(createPeople(core({rooms: {invite: fails(error)}})).invite('!r', WRONG)).rejects.toThrow(words)
})

it('doesn’t say whom of several it is, because the server doesn’t', async () => {
  const group = (...people: string[]) => createJoining(core({rooms: {create: fails(refusal(502))}})).group({name: 'Film night', people, encrypted: true})
  await expect(group(WRONG)).rejects.toThrow('The server example.org doesn’t answer')
  await expect(group(WRONG, '@kim:example.net')).rejects.toThrow('The server of somebody you chose doesn’t answer, so they couldn’t be invited. Check the spelling, leave them out, or try again later.')
  const alone = createJoining(core({rooms: {create: fails(refusal(403))}})).group({name: 'Notes', people: [], encrypted: true})
  await expect(alone, 'nobody was to be invited').rejects.toThrow('The group couldn’t be made. Try again in a moment.')
})
