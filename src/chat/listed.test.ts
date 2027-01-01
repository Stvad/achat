import {expect, it} from 'vitest'
import type {TimelineItemView} from '@/engine/generated/protocol'
import {item} from './engine.testing'
import {asListed} from './listed'

const named = {kind: 'state_event', event_type: 'm.room.name', state_key: '', content: {name: 'Club'}, prev_content: null, change: {kind: 'room_name', name: 'Club', previous: null}}
const joined = {kind: 'membership', user_id: '@bea:x', display_name: 'Bea', change: 'joined'}
const renamed = {kind: 'profile_change', user_id: '@bea:x', display_name: {old: 'a', new: 'b'}, avatar: null}
const row = (content: object, visibility: string) => item('a', {row: 'event', content, visibility} as never) as TimelineItemView

it.each([[named, 'always'], [joined, 'membership'], [renamed, 'profile_change'], [{...named, event_type: 'm.room.create', change: null}, 'hidden'], [{kind: 'message', body: 'hi'}, 'always']])('keeps %j, which is %s', (content, visibility) => {
  const one = row(content, visibility)
  expect(asListed(one)).toBe(one)
})

it.each([[named], [joined], [renamed]])('gives %j no content where it’s hidden', content => {
  expect(asListed(row(content, 'hidden')).content).toMatchObject({kind: 'hidden_event', content: null})
})
