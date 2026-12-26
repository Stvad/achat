#!/usr/bin/env node
// What the notification test has found so far. docs/notification-test.md says how to read it.
//   pnpm push:report [--local [--persist-to <dir>]] [--json]
import {execFileSync} from 'node:child_process'
import {parseArgs} from 'node:util'

const HOUR = 60 * 60 * 1000
const MINUTE = 60 * 1000
const QUERIES = [
  'SELECT id, label, ends_at, stopped_at, dead_at FROM push_test_devices ORDER BY label, id',
  'SELECT device_id, sent_at, status, received_at FROM push_test_pings',
  'SELECT device_id, at, kind FROM push_test_losses ORDER BY at',
]

const median = sorted => {
  const middle = Math.floor(sorted.length / 2)
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
}

/** One entry per device. A push can arrive for a day after it was sent, so until then it's
 *  `waiting` rather than `missed`. `refused` never left: the push service didn't take it. */
export const summarize = ([devices, pings, losses], now) => devices.map(device => {
  const mine = pings.filter(ping => ping.device_id === device.id)
  // A ping can arrive although our request timed out before the push service answered.
  const sent = mine.filter(ping => ping.received_at !== null || (ping.status >= 200 && ping.status < 300))
  const arrived = sent.filter(ping => ping.received_at !== null)
  const pending = sent.filter(ping => ping.received_at === null)
  const waiting = pending.filter(ping => now - ping.sent_at < 24 * HOUR).length
  const delays = arrived.map(ping => ping.received_at - ping.sent_at).sort((a, b) => a - b)
  return {
    label: device.label,
    state: device.stopped_at !== null ? 'turned off' : device.ends_at <= now ? 'finished' : device.dead_at !== null ? 'subscription lost' : 'running',
    sent: sent.length,
    arrived: arrived.length,
    missed: pending.length - waiting,
    waiting,
    refused: mine.length - sent.length,
    over5Minutes: delays.filter(delay => delay > 5 * MINUTE).length,
    medianDelay: delays.length ? median(delays) : null,
    worstDelay: delays.at(-1) ?? null,
    lastArrival: arrived.length ? Math.max(...arrived.map(ping => ping.received_at)) : null,
    losses: losses.filter(loss => loss.device_id === device.id).map(({at, kind}) => ({at, kind})),
  }
})

const duration = ms =>
  ms === null ? '-' : ms < MINUTE ? `${(ms / 1000).toFixed(1)}s` : ms < HOUR ? `${Math.round(ms / MINUTE)}min` : `${(ms / HOUR).toFixed(1)}h`
const when = ms => ms === null ? '-' : new Date(ms).toLocaleString([], {month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit'})

const main = () => {
  const {values} = parseArgs({options: {local: {type: 'boolean'}, 'persist-to': {type: 'string'}, json: {type: 'boolean'}}})
  const where = values.local ? ['--local', ...(values['persist-to'] ? ['--persist-to', values['persist-to']] : [])] : ['--remote']
  const output = execFileSync('pnpm', ['exec', 'wrangler', 'd1', 'execute', 'DB', ...where, '--json', '--command', QUERIES.join(';')], {encoding: 'utf8'})
  const report = summarize(JSON.parse(output).map(({results}) => results), Date.now())
  if (values.json) return console.log(JSON.stringify(report))
  if (!report.length) return console.log('No devices have joined the test yet.')
  console.table(report.map(device => ({
    device: device.label, state: device.state, sent: device.sent, arrived: device.arrived, missed: device.missed, waiting: device.waiting,
    refused: device.refused, 'over 5min': device.over5Minutes, median: duration(device.medianDelay), worst: duration(device.worstDelay),
    lost: device.losses.length, 'last arrival': when(device.lastArrival),
  })))
  for (const {label, losses} of report) for (const {at, kind} of losses) console.log(`${label}: subscription ${kind}, ${when(at)}`)
}

if (import.meta.main) main()
