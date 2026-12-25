import {expect, it} from 'vitest'
import {summarize} from './push-report.mjs'

const HOUR = 60 * 60 * 1000
const NOW = 100 * HOUR
const device = over => ({id: 'a', label: 'Phone', ends_at: NOW + 1, stopped_at: null, dead_at: null, ...over})
const ping = (hoursAgo, delay, status = 201) => {
  const sent_at = NOW - hoursAgo * HOUR
  return {device_id: 'a', sent_at, status, received_at: delay === null ? null : sent_at + delay}
}

it('separates what arrived, was missed, may still arrive, and was never accepted', () => {
  const pings = [
    ping(50, 3000), ping(40, 1000), ping(30, 10 * 60 * 1000), ping(28, 2000, 0), ping(25, null), ping(3, null), ping(2, null, 410), ping(1, null, 0), ping(0, null, null),
    {...ping(50, 9000), device_id: 'b'},
  ]
  const losses = [{device_id: 'a', at: NOW - 2 * HOUR, kind: 'refused'}, {device_id: 'b', at: 1, kind: 'missing'}]
  expect(summarize([[device()], pings, losses], NOW)).toEqual([{
    label: 'Phone', state: 'running', sent: 6, arrived: 4, missed: 1, waiting: 1, refused: 3, over5Minutes: 1,
    medianDelay: 2500, worstDelay: 10 * 60 * 1000, lastArrival: NOW - 28 * HOUR + 2000, losses: [{at: NOW - 2 * HOUR, kind: 'refused'}],
  }])
})

it('describes a device that has had nothing yet, and each way of ending', () => {
  const [fresh, ...ended] = summarize([[device(), device({stopped_at: 1}), device({ends_at: NOW}), device({dead_at: 1})], [], []], NOW)
  expect(fresh).toMatchObject({sent: 0, medianDelay: null, worstDelay: null, lastArrival: null, losses: []})
  expect(ended.map(({state}) => state)).toEqual(['turned off', 'finished', 'subscription lost'])
})
