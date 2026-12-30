import {writeFileSync, mkdirSync} from 'node:fs'
const sleep = ms => new Promise(resolve => setTimeout(resolve, ms))
export const run = async ({page, app, signIn, unlock}) => {
  const log = []
  try {
    await page.goto(app); await signIn(); await unlock(); await sleep(4000)
    log.push(await page.evaluate(async () => {
      const {messages, timeline} = globalThis.probeRpc
      const room = globalThis.probeEvents.flatMap(({event}) => JSON.stringify(event).match(/![\w-]+(?=[^}]*Secret plans)/g) ?? [])[0]
      const text = {msgtype: 'm.text', body: 'before'}
      const pause = ms => new Promise(resolve => setTimeout(resolve, ms))
      const errors = []
      await messages.sendRawEvent({room_id: room, event_type: 'm.room.message', content: text}).catch(error => errors.push(String(error)))
      await pause(3000)
      const {items, subscription} = await timeline.subscribe({room_id: room, hidden_events: false})
      await timeline.unsubscribe({subscription})
      const about = items.findLast(item => item.content.kind === 'message')
      await messages.sendRawEvent({room_id: room, event_type: 'm.room.message', content: {...text, body: '* after', 'm.new_content': {...text, body: 'after'}, 'm.relates_to': {rel_type: 'm.replace', event_id: about?.event_id}}}).catch(error => errors.push(String(error)))
      await pause(3000)
      const kinds = {}
      for (const type of ['m.room.message', 'm.room.encrypted', 'm.reaction']) kinds[type] = (await timeline.events({room_id: room, event_type: type, limit: 10})).map(e => [e.type, e.origin_server_ts, e.content?.body ?? Object.keys(e.content ?? {}), e.content?.['m.relates_to']?.rel_type])
      return {room, errors, count: items.length, encrypted: items.map(i => i.shield), kinds, feed: globalThis.probeEvents.filter(({event}) => event.type === 'widget_room_event' && event.event.room_id === room).map(({event}) => [event.event.type, event.event.origin_server_ts]).slice(-4)}
    }))
  } catch (error) { log.push(String(error.stack)) } finally {
    mkdirSync('shots', {recursive: true})
    writeFileSync('shots/reactions.json', JSON.stringify(log, null, 1))
  }
}
