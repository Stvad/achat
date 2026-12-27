// Somebody who has never seen achat: a small model that has nothing but a device in its hands. It runs
// as `claude -p` without any tool of its own, in an empty folder, and reaches the device over MCP.
import {spawn} from 'node:child_process'
import {once} from 'node:events'
import {mkdtempSync, rmSync} from 'node:fs'
import {createServer} from 'node:http'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {text} from 'node:stream/consumers'

const string = description => ({type: 'string', description})
const number = description => ({type: 'number', description})
const oneOf = (options, description) => ({type: 'string', enum: options, description})

const SAYING = {
  surprise: string('What surprised, confused or annoyed you in what you see now, after your last step. Honestly, and “nothing” if nothing did.'),
  expect: string('What you’re about to do, why, and what you expect to see after it.'),
}

const toolsFor = ({sees, kinds}) => {
  const place = sees === 'words' ? {number: number('The number in brackets of what you mean, from what you last heard.')}
    : {x: number('How far from the left edge of the picture, in its pixels.'), y: number('How far from its top edge.')}
  const isPhone = kinds.includes('phone')
  const tools = {
    look: ['Look at the screen again, without touching anything.', {}],
    tap: [isPhone ? 'Tap on something with your finger.' : 'Click on something.', place],
    hold: isPhone ? ['Keep your finger on something. You only see the screen again once you let go.', {...place, seconds: number('How long, from 1 to 10.')}]
      : ['Click on something with the right mouse button.', place],
    scroll: ['Scroll. To see what’s further down, scroll down.', {direction: oneOf(['up', 'down'])}],
    ...isPhone && {swipe: ['Put your finger on something and swipe it sideways.', {...place, direction: oneOf(['left', 'right'])}]},
    ...kinds.includes('computer') && sees === 'picture' && {point: ['Move the mouse over something without clicking.', place]},
    type: ['Type on the keyboard. It goes where the cursor is, so tap on a text field first.', {text: string('Exactly what to type.')}],
    key: ['Press one key.', {key: oneOf(['Enter', 'Escape', 'Backspace', 'Tab', 'ArrowUp', 'ArrowDown', 'Select all', 'Undo'])}],
    paste: ['Paste what was last copied where the cursor is.', {}],
    back: [isPhone ? 'The phone’s own back gesture or button.' : 'The browser’s back button.', {}],
    reopen: ['Close the app completely and open it again.', {}],
    wait: ['Do nothing for a while.', {seconds: number('At most 60.')}],
    answer: ['Answer a question that the browser or the phone itself asks.', {yes: {type: 'boolean'}}],
    choose_photos: ['Pick from your photos, once your device shows them.', {names: {type: 'array', items: {type: 'string'}}}],
    see_what_you_kept: ['Look at what you’ve kept outside of the app: your downloads and your password manager.', {}],
    ...isPhone && {airplane_mode: ['Switch your phone’s airplane mode on or off, in the phone’s own quick settings.', {on: {type: 'boolean'}}]},
    ...kinds.length > 1 && {pick_up: ['Turn to your other device. Everything you do is on the one you turned to last.', {device: oneOf(kinds)}]},
  }
  return [
    ...Object.entries(tools).map(([name, [description, properties]]) => ({name, description,
      inputSchema: {type: 'object', properties: {...SAYING, ...properties}, required: [...Object.keys(SAYING), ...Object.keys(properties)]}})),
    {name: 'finish', description: 'Put the device down: you’re done, or you give up as a real person would at some point.', inputSchema: {type: 'object', properties: {
      managed: oneOf(['yes', 'no', 'not sure'], 'Whether you got what you wanted.'),
      answer: string('What you were asked to say or find out, if anything.'),
      hardest: string('The moment in which you were most lost, and what you had expected there. “none” if there was none.'),
      unclear: {type: 'array', items: {type: 'string'}, description: 'Words, signs or places in the app that you didn’t understand or found misleading, each with what you thought it meant.'},
      ease: number('How easy it was, from 1 (I’d never use this again) to 5 (I didn’t have to think).'),
    }, required: ['managed', 'answer', 'hardest', 'unclear', 'ease']}},
  ]
}

const PASTS = ['WhatsApp', 'Element', 'Slack', 'Signal']
const WAYS = {
  careful: 'You read what’s on the screen before you touch anything.',
  hasty: 'You’re in a hurry: you tap first and read later, and sometimes your finger taps twice.',
  wavering: 'You get distracted: at least twice before you’re done, and best in the middle of something, you go back to look at another chat, and then return and expect to find things as you left them.',
}

export const briefing = ({sees, way, past, goal, kinds}) => `You are Sam, 34, not especially good with computers and not especially bad. You’ve chatted with ${past} for years. Today you use a chat app called achat, which you’ve never seen before. Nobody is there to explain it. ${WAYS[way]}

${kinds.length > 1 ? 'You have your phone and your computer in front of you, and start with the computer.' : `You hold your ${kinds[0]}.`} ${sees === 'words' ? 'You can’t see, and use a screen reader: after each step you hear what’s on the screen now, with a number for each thing that you can touch.' : 'After each step you get a picture of the screen. To touch something, say where it is in that picture.'} You can’t do or know anything beyond that.

What you want: ${goal}

Do one step at a time. Before each, say honestly what surprised you in what you see, and what you expect of the step. Don’t be polite about the app: you help its makers by saying where a sign means nothing to you, where words mislead you, where you had to guess, or where nothing seemed to happen. But don’t invent troubles either. If you’re stuck, try what you’d try in real life, and give up when you would in real life. Once you’re done, use “finish”.`

/** Small models sometimes write everything into the first field. Doing half of that would confuse them more. */
const missing = (tools, name, given) => tools.find(tool => tool.name === name)?.inputSchema.required.filter(key => given[key] === undefined) ?? []

/** `take(name, args)` does a step and gives MCP content. Resolves to the address. */
const serve = async (tools, take) => {
  const answer = async ({method, params}) => {
    if (method === 'initialize') return {protocolVersion: params.protocolVersion, capabilities: {tools: {}}, serverInfo: {name: 'device', version: '1'}}
    if (method === 'tools/list') return {tools}
    if (method === 'tools/call') {
      const {name, arguments: given = {}} = params
      const lacks = missing(tools, name, given)
      if (lacks.length) return {isError: true, content: [{type: 'text', text: `Nothing was done, because this was missing: ${lacks.join(', ')}. Give each by itself.`}]}
      return {content: await take(name, given)}
    }
    return {}
  }
  const server = createServer(async (request, response) => {
    if (request.method !== 'POST') return response.writeHead(405).end()
    const message = JSON.parse(await text(request))
    if (message.id === undefined) return response.writeHead(202).end()
    const reply = await answer(message).then(result => ({result}), error => ({error: {code: -32000, message: error.message}}))
    response.writeHead(200, {'content-type': 'application/json'}).end(JSON.stringify({jsonrpc: '2.0', id: message.id, ...reply}))
  }).listen(0, '127.0.0.1')
  await once(server, 'listening')
  return {url: `http://127.0.0.1:${server.address().port}/`, stop: () => server.close()}
}

/** Lets a person loose. `take` gets every step. Ends when they put the device down, or after `minutes`. */
export const letLoose = async ({person, take, model, minutes}) => {
  const server = await serve(toolsFor(person), take)
  const nowhere = mkdtempSync(join(tmpdir(), 'phone-')) // the model may see what it's called
  const child = spawn('claude', ['-p', '--model', model, '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--no-session-persistence',
    '--mcp-config', JSON.stringify({mcpServers: {device: {type: 'http', url: server.url}}}), '--allowedTools', 'mcp__device', '--output-format', 'json', '--system-prompt', briefing(person)],
  {cwd: nowhere, stdio: ['pipe', 'pipe', 'pipe'], env: {...process.env, MAX_MCP_OUTPUT_TOKENS: '50000'}})
  const kill = () => child.kill()
  process.once('exit', kill)
  child.stdin.end('Your screen is in front of you. Begin by looking at it.')
  const timer = setTimeout(kill, minutes * 60_000)
  const [out, err] = await Promise.all([text(child.stdout), text(child.stderr)])
  clearTimeout(timer)
  process.off('exit', kill)
  server.stop()
  rmSync(nowhere, {recursive: true, force: true})
  try {
    const {total_cost_usd: cost, result, is_error: failed} = JSON.parse(out)
    return {cost, result, failed}
  } catch {
    return {cost: 0, result: `${out}\n${err}`.slice(-1000), failed: true}
  }
}

/** The nth person for a goal: by pictures and words in turn, and every third on a computer. `goalNumber` keeps
 *  all goals from getting the same few people. */
export const personFor = (n, goalNumber, {devices}) => ({
  sees: n % 2 ? 'words' : 'picture',
  kinds: devices ?? [(n + goalNumber) % 3 === 2 ? 'computer' : 'phone'],
  way: Object.keys(WAYS)[(n + goalNumber) % 3],
  past: PASTS[(n + goalNumber) % PASTS.length],
})
