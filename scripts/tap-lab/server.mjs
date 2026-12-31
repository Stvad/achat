// Finds out what a tap on a notification does on a real iPhone or iPad, with a small page of its own, without achat, an account or anything private.
//   node scripts/tap-lab/server.mjs --into <folder outside of the repository> [--port 5290] [--origin https://<where the device finds it>]
// Serves the page to this computer only. For a device, something has to give it an https address. What the page and its service worker see comes
// into <folder>/log.jsonl, one line for each event. The steps are in steps.mjs, and README.md says how to read the outcome.
import {appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync} from 'node:fs'
import {createServer} from 'node:http'
import {join, resolve} from 'node:path'
import {parseArgs} from 'node:util'
import {crc32, deflateSync} from 'node:zlib'
import {createVapidKey, parseTarget, sendPush, vapidPublicKey} from '../../worker/webpush.ts'
import {STEPS} from './steps.mjs'

const {values: {into, port, origin: given}} = parseArgs({options: {into: {type: 'string'}, port: {type: 'string', default: '5290'}, origin: {type: 'string'}}})
const {origin} = new URL(given ?? `http://localhost:${port}`)
if (!into) throw new Error('Say where the log goes: --into <folder>')
const folder = resolve(into)
mkdirSync(folder, {recursive: true})
const [keyFile, logFile] = ['key.json', 'log.jsonl'].map(name => join(folder, name))
if (!existsSync(keyFile)) writeFileSync(keyFile, JSON.stringify(await createVapidKey()), {mode: 0o600})
const vapid = JSON.parse(readFileSync(keyFile, 'utf8'))

const note = entry => {
  const line = JSON.stringify({at: new Date().toISOString().slice(11, 23), ...entry})
  appendFileSync(logFile, `${line}\n`)
  console.log(line)
}

/** `colourAt` gives red, green and blue. */
const drawing = colourAt => {
  const size = 180
  const chunk = (type, data) => {
    const body = Buffer.concat([Buffer.from(type), data])
    const [length, sum] = [Buffer.alloc(4), Buffer.alloc(4)]
    length.writeUInt32BE(data.length)
    sum.writeUInt32BE(crc32(body))
    return Buffer.concat([length, body, sum])
  }
  const head = Buffer.alloc(13)
  head.writeUInt32BE(size, 0)
  head.writeUInt32BE(size, 4)
  head.set([8, 2, 0, 0, 0], 8)
  const rows = Array.from({length: size}, (_, y) => Buffer.from([0, ...Array.from({length: size}, (_, x) => colourAt(x / size, y / size)).flat()]))
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', head), chunk('IDAT', deflateSync(Buffer.concat(rows))), chunk('IEND', Buffer.alloc(0))])
}
const PICTURES = {
  /** One colour, so that nobody takes it for achat's. */
  '/icon.png': drawing(() => [230, 120, 20]),
  /** For a notification, and nothing like the one before: a white cross on blue. */
  '/picture.png': drawing((x, y) => (Math.abs(x - 0.5) < 0.12 || Math.abs(y - 0.5) < 0.12 ? [255, 255, 255] : [20, 60, 220])),
}

let target = null
let count = 0
const send = async step => {
  const {way, waitsMs, hasPicture} = STEPS[step]
  const n = ++count
  note({from: 'server', what: 'will send', step, n, way, inMs: waitsMs})
  await new Promise(done => setTimeout(done, waitsMs))
  const [title, body] = [`Test ${step + 1}`, 'Tap this.']
  const navigate = way === 'path' ? `${origin}/arrived?n=${n}` : `${origin}/#/arrived/${n}`
  const icon = hasPicture ? `${origin}/picture.png` : undefined
  const payload = way === 'declarative' ? {web_push: 8030, notification: {title, body, navigate, tag: `n${n}`, icon}} : {n, title, body, way, icon, ...(way !== 'click' && {navigate})}
  const status = await sendPush(target, JSON.stringify(payload), {vapid, subject: origin, ttlSeconds: 120, urgency: 'high'})
  note({from: 'server', what: 'sent', step, n, way, status})
}

const read = async request => {
  let text = ''
  for await (const part of request) if ((text += part).length > 100_000) throw new Error('Too long')
  return JSON.parse(text || 'null')
}
const PAGES = {'/sw.js': ['sw.js', 'text/javascript'], '/page.js': ['page.js', 'text/javascript'], '/steps.mjs': ['steps.mjs', 'text/javascript']}
createServer(async (request, response) => {
  const {pathname} = URL.parse(request.url, origin) ?? {}
  const answer = (body, type = 'application/json', status = 200) => response.writeHead(status, {'content-type': type, 'cache-control': 'no-store'}).end(body)
  try {
    if (request.method === 'POST') {
      const body = await read(request)
      if (pathname === '/log') note(body)
      else if (pathname === '/subscribe') {
        target = await parseTarget(body)
        note({from: 'server', what: target ? 'can send now' : 'that’s no subscription'})
      } else if (pathname === '/go' && target && STEPS[body?.step]) void send(body.step).catch(error => note({from: 'server', what: 'failed', why: String(error)}))
      else return answer('{}', undefined, 400)
      return answer('{}')
    }
    if (pathname === '/key') return answer(JSON.stringify(vapidPublicKey(vapid)))
    if (PICTURES[pathname]) return answer(PICTURES[pathname], 'image/png')
    if (pathname === '/manifest.json') return answer(JSON.stringify({name: 'Tap test', short_name: 'Tap test', id: '/', start_url: '/', scope: '/', display: 'standalone', icons: [{src: '/icon.png', sizes: '180x180', type: 'image/png'}]}))
    const [file, type] = PAGES[pathname] ?? ['index.html', 'text/html; charset=utf-8']
    return answer(readFileSync(new URL(file, import.meta.url)), type)
  } catch (error) {
    note({from: 'server', what: 'failed', why: String(error)})
    if (!response.headersSent) answer('{}', undefined, 500)
  }
}).listen(Number(port), '127.0.0.1', () => note({from: 'server', what: `http://localhost:${port}`}))
