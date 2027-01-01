// Claude's messages about a pull request as a card. What it's made of is in src/features/pullRequests/pullCard.test.ts.
import assert from 'node:assert/strict'
import {openRoom, plainText} from './fixture.mjs'

export const everyFewHours = 'what it’s made of and where its button leads has fast tests (pullCard.test.ts, PullRequest.test.tsx)'

const MERGE = 'https://achat-merge.vlad-ccc.workers.dev/7'
const GITHUB = 'https://github.com/Stvad/achat/pull/7'

export const run = async ({page, app, alice, bob, signIn, unlock, step, shot}) => {
  await bob.setDisplayName('Claude')
  const {room_id: roomId} = await alice.createRoom({name: 'Workshop', invite: [bob.getUserId()]})
  await bob.joinRoom(roomId)
  const said = end => ({
    msgtype: 'm.text', body: 'The pull request is ready for review.', format: 'org.matrix.custom.html',
    formatted_body: '<p>The pull request is ready for review. It says:</p><blockquote><p>Show the weekday beside each date</p><p>Every date now has its weekday, such as <strong>Sat 3 May</strong>.</p><ul><li>in conversations</li><li>in threads</li></ul><p>Not tested: A real iPhone.</p></blockquote>'
      + `<p>1 file, +31 −4 lines.<br>Its description says more than this:<br><a href="${GITHUB}">${GITHUB}</a></p><p>${end}</p>`,
  })
  const {event_id: id} = await bob.sendMessage(roomId, said(`The checks passed. It needs the owner’s approval, because it didn’t start with a request here. The owner merges it with their fingerprint: <a href="${MERGE}">${MERGE}</a>`))
  await page.goto(app)
  await signIn()
  await unlock()
  await openRoom(page, /Workshop/)
  const card = page.getByRole('article')
  await card.getByRole('heading', {name: 'Show the weekday beside each date'}).waitFor()
  await card.getByText('Ready for review', {exact: true}).waitFor()
  await card.getByRole('listitem').getByText('in threads').waitFor()
  assert.equal(await card.getByRole('link', {name: 'See it on GitHub'}).getAttribute('href'), GITHUB)
  await shot('ready')
  step('a pull request that’s ready is a card with its title, description and state')

  const button = card.getByRole('link', {name: 'Approve and merge on achat-merge.vlad-ccc.workers.dev', exact: true})
  assert.deepEqual([await button.getAttribute('href'), await button.getAttribute('target')], [MERGE, '_blank'])
  await button.click({trial: true}) // fails if something is over it
  step('its button leads to the page for merging')

  const merged = said('It’s merged.')
  await bob.sendMessage(roomId, {...merged, 'm.new_content': merged, 'm.relates_to': {rel_type: 'm.replace', event_id: id}})
  await card.getByText('Merged', {exact: true}).waitFor()
  assert.equal(await card.getByRole('link', {name: 'Approve and merge'}).count(), 0)
  await shot('merged')
  step('and once Claude says that it’s merged, so does the card')

  await plainText(bob, roomId, 'The pull request is ready for review.')
  await page.locator('.text:not(article)', {hasText: 'ready for review'}).waitFor()
  step('what isn’t about one in Claude’s way stays a message')
}
