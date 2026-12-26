// What the page for merging with a passkey may have done here. Whoever calls this has checked the
// signature (merge/door.ts). Nothing on the internet may reach it by itself.
import type {Main, View} from '../../merge/door'
import {everyone, type Desk} from './desk'
import type {Found} from './found'
import {mergeSigned} from './results'

export const connectButton = (desk: Desk): Main => ({
  show: async number => {
    const proposal = await desk.proposals.byNumber(number)
    if (!proposal) return null
    const {state, found: json} = proposal
    const found = state === 'open' && json !== null ? JSON.parse(json) as Found : null
    const view: View = {state, change: found && found.change}
    return {view, approve: found && found.change.problem === null ? found.approve : null}
  },
  merge: (approved, device) => mergeSigned(desk, approved, device),
  tell: async (occasion, words) => {
    await desk.matrix.send(`claude-passkey-${occasion}`, {msgtype: 'm.text', body: words, 'm.mentions': {user_ids: everyone(desk, role => role === 'owner')}})
  },
})
