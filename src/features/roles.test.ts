import {expect, it} from 'vitest'
import type {Power, RoomPerson} from '@/chat/api'
import {whatChanges} from './roles'

const ADMIN: Power[] = ['remove', 'ban', 'delete', 'change', 'roles']
const MODERATOR: Power[] = ['remove', 'ban', 'delete', 'change']
const bea = {id: '@bea:x', name: 'Bea', me: false} as RoomPerson
const me = {id: '@me:x', name: 'Me', me: true} as RoomPerson
const usual = {person: bea, room: 'Lake', now: [], canTakeBack: true, others: true}

it('says what someone can do then, by the rules of that room', () => {
  expect(whatChanges({...usual, role: 'moderator', then: MODERATOR})).toBe('Make Bea (@bea:x) a moderator of “Lake”? They can then remove people, ban them, delete what others wrote and change the room’s name and picture.')
  expect(whatChanges({...usual, role: 'moderator', then: ['ban']})).toContain('They can then ban people.')
  expect(whatChanges({...usual, role: 'moderator', then: []})).toContain('changes nothing')
})

it('says what someone can’t do any more', () => {
  expect(whatChanges({...usual, role: 'moderator', now: ADMIN, then: MODERATOR})).toBe('Make Bea (@bea:x) a moderator of “Lake”? They can then no longer change who has which role.')
})

it('says when it can’t be taken back', () => {
  expect(whatChanges({...usual, role: 'admin', then: ADMIN, canTakeBack: false})).toContain('only they can give it up')
  expect(whatChanges({...usual, role: 'admin', then: ADMIN})).not.toContain('take this back')
  expect(whatChanges({...usual, person: me, role: 'member', now: ADMIN, then: []})).toContain('You can’t take this back yourself.')
})

it('warns the last one who can change roles', () => {
  const alone = {...usual, person: me, now: ADMIN, others: false}
  expect(whatChanges({...alone, role: 'member', then: []})).toContain('nobody could ever give it back')
  expect(whatChanges({...alone, role: 'moderator', then: ADMIN})).not.toContain('nobody could ever')
})
