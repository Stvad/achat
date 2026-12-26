import {expect, it, vi} from 'vitest'
import {connectMatrix} from './matrix'

const member = (membership: string, sender: string, previous?: string) => ({
  type: 'm.room.member', origin_server_ts: 1, state_key: '@guest:x', sender, content: {membership}, unsigned: {replaces_state: previous},
})
const invitation = member('invite', '@owner:x')
const joined = member('join', '@guest:x', '$invite')

it.each([
  ['an accepted invitation followed by a profile update', {...member('join', '@guest:x', '$join'), origin_server_ts: 3}, invitation, true],
  ['another inviter', joined, member('invite', '@other:x'), false],
  ['a different invitee', joined, {...invitation, state_key: '@other:x'}, false],
  ['a previous stay in the room', member('leave', '@guest:x', '$invite'), invitation, false],
  ['missing history', joined, null, false],
  ['a pending invitation', invitation, invitation, false],
])('checks the current invitation with %s', async (_, current, invite, allowed) => {
  const events = new Map([['$join', joined], ['$invite', invite]])
  vi.stubGlobal('fetch', async (url: string) => {
    if (url.endsWith('/members?membership=join')) return Response.json({chunk: [current]})
    const id = decodeURIComponent(url.split('/').at(-1)!)
    const event = events.get(id)
    return event ? Response.json({...event, event_id: id}) : Response.json({}, {status: 404})
  })
  const matrix = connectMatrix('https://hs.x', '!room:x', 'token')
  expect(await matrix.invitedBy('@guest:x', '@owner:x', 2)).toBe(allowed)
})
