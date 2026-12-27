// What the page for merging with a passkey may have done here. Whoever calls this has checked the
// signature (merge/door.ts). Nothing on the internet may reach it by itself.
import type {Main} from '../../merge/door'
import type {Desk} from './desk'
import {keyOf} from './early'
import {foundIn} from './found'
import {mergeSigned} from './results'

export const connectButton = (desk: Desk): Main => ({
  show: async number => {
    const proposal = await desk.proposals.byNumber(number)
    if (!proposal) return null
    const {state, offer_id: offer} = proposal
    const found = foundIn(proposal)
    if (!found) return {view: {state, change: null}, approve: null}
    const signature = found.change.isRunning ? await desk.proposals.signature(number) : null
    const isApproved = signature?.about === keyOf(found.approve) && signature.message_id === offer
    return {view: {state, change: {...found.change, isApproved}}, approve: found.change.problem === null ? found.approve : null}
  },
  merge: (approved, by) => mergeSigned(desk, approved, by),
  tell: async (occasion, words) => {
    await desk.matrix.send(`claude-passkey-${occasion}`, {msgtype: 'm.text', body: words, 'm.mentions': {user_ids: [desk.settings.owner]}})
  },
})
