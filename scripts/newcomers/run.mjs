#!/usr/bin/env node
// Has people who have never seen achat use it, and writes down where they stumble:
//   pnpm newcomers [goal]... [--people 2] [--first 0] [--at-once 3] [--out <folder>] [--model haiku] [--minutes 20]
// It needs the built app and Claude Code (`claude`), signed in. Without goals it takes all of goals.mjs.
// With the folder of a round that was stopped it does the rest.
// Each goal gets `--people` people from number `--first` on: others are used to other apps, are in more of a
// hurry, or have a computer. No more than `--at-once` at the same time, and fewer while this computer is busy.
// Read report.md in the folder, and look at the pictures: a small model also stumbles for reasons of its own.
// By hand, for a goal: `pnpm newcomers <goal> --by-hand` prints how.
import {existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync} from 'node:fs'
import {tmpdir} from 'node:os'
import {join} from 'node:path'
import {parseArgs} from 'node:util'
import {PASSWORD, until} from '../browser/fixture.mjs'
import {runCrowd} from '../crowd.mjs'
import {openDevice} from './device.mjs'
import {GOALS} from './goals.mjs'
import {letLoose, personFor} from './person.mjs'
import {drawPhotos} from './photos.mjs'
import {buildWorld, SERVER} from './world.mjs'

const {values, positionals} = parseArgs({allowPositionals: true, options: {
  people: {type: 'string', default: '2'}, first: {type: 'string', default: '0'}, 'at-once': {type: 'string', default: '3'}, out: {type: 'string'},
  model: {type: 'string', default: 'haiku'}, minutes: {type: 'string', default: '20'}, 'by-hand': {type: 'boolean', default: false},
}})
const unknown = positionals.find(name => !GOALS[name])
if (unknown) throw new Error(`There is no goal called ${unknown}. There are: ${Object.keys(GOALS).join(', ')}.`)
if (!existsSync('dist/index.html')) throw new Error('Build the app first: pnpm build')
const out = values.out ?? mkdtempSync(join(tmpdir(), 'achat-newcomers-'))
mkdirSync(out, {recursive: true})

const print = console.log
// The Matrix SDK also logs through a global logger that ignores the one it's given.
for (const method of ['log', 'debug', 'info', 'warn', 'trace']) console[method] = () => {}

// Such as a friend's app that is stopped while it sends something. The other lives go on.
process.on('unhandledRejection', error => print(`(Nobody waited for this: ${error?.message})`))
// Everything started from here ends with this process.
for (const signal of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.once(signal, () => process.exit(1))

const STEPS = 60

const signIn = async ({page}, {recoveryKey}) => {
  await page.getByRole('button', {name: `Sign in with ${SERVER}`}).click()
  await page.getByLabel('Username').fill('sam')
  await page.getByLabel('Password').fill(PASSWORD)
  await page.getByRole('button', {name: 'Sign in'}).click()
  await page.getByRole('link', {name: /Dinner club/}).waitFor()
  if (!recoveryKey) return
  await page.getByRole('button', {name: 'Enter recovery key'}).click()
  await page.getByLabel('Recovery key or passphrase').fill(recoveryKey)
  await page.getByRole('button', {name: 'Unlock'}).click()
  await page.getByLabel('Recovery key or passphrase').waitFor({state: 'detached'})
}

const live = async ({name, n, photos}) => {
  const goal = GOALS[name]
  const person = personFor(n, Object.keys(GOALS).indexOf(name), goal)
  const dir = join(out, `${name}-${n}`)
  mkdirSync(dir, {recursive: true})
  const world = await buildWorld({photo: readFileSync(photos.find(({name}) => name === 'cat.jpg').path), newHere: goal.newHere, only: goal.only})
  const devices = {}
  const steps = []
  let said = null
  try {
    if (!goal.newHere) await world.tell()
    for (const kind of person.kinds) {
      devices[kind] = await openDevice({kind, sees: person.sees, app: world.app, frontPort: world.frontPort, photos: photos.filter(({name}) => name !== 'cat.jpg')})
      if (!goal.signedOut && kind === person.kinds[0]) {
        await signIn(devices[kind], world)
        if (goal.newHere) await world.tell()
        await devices[kind].page.getByText('platform 6').waitFor()
      }
    }
    // The first device is the one that has been in use, and what's new to the person comes last.
    let current = devices[person.kinds.at(-1)]
    Object.assign(world, {firstDevice: devices[person.kinds[0]], newDevice: current, startedAt: Date.now()})
    await goal.begin?.(world)
    world.comeAlive()
    const goalText = goal.says(world)

    const take = async (what, {surprise, expect, ...details}) => {
      if (what === 'finish') {
        said = details
        return [{type: 'text', text: 'You put it down. Say goodbye in one word.'}]
      }
      if (steps.length >= STEPS) return [{type: 'text', text: 'It’s late, and you’ve had enough of this. Use “finish” now.'}]
      const slips = what === 'tap' && person.way === 'hasty' && steps.length % 4 === 3
      let trouble = null
      if (what === 'pick_up') current = devices[details.device]
      else if (what !== 'look') trouble = await current.act(what, {...details, slips})
      const {text, picture} = await current.look()
      const image = `${String(steps.length + 1).padStart(2, '0')}.png`
      if (picture) writeFileSync(join(dir, image), picture)
      steps.push({what, details, slips, surprise, expect, trouble, text, image: picture ? image : null, on: current.kind})
      writeFileSync(join(dir, 'steps.json'), JSON.stringify(steps, null, 1))
      const words = [slips && 'Your finger slipped, and tapped twice.', trouble, text].filter(Boolean).join('\n')
      return [
        ...words || !picture ? [{type: 'text', text: words || 'Nothing to see.'}] : [],
        ...picture && person.sees === 'picture' ? [{type: 'image', data: picture.toString('base64'), mimeType: 'image/png'}] : [],
      ]
    }

    if (values['by-hand']) return await byHand({take, person, goalText})
    const {cost, result, failed} = await letLoose({person: {...person, goal: goalText}, take, model: values.model, minutes: Number(values.minutes)})
    world.said = said ?? {answer: ''}
    let worked
    await until('it to have arrived', async () => {
      worked = await Promise.resolve(goal.worked(world)).catch(error => error.message)
      return worked === true
    }, 5000).catch(() => {}) // then `worked` says what's there instead
    const problems = Object.values(devices).flatMap(device => device.problems)
    const life = {name, n, person, goalText, steps, said, worked, cost, problems, ...(failed || !said) && {ended: result}}
    writeFileSync(join(dir, 'life.json'), JSON.stringify(life, null, 1))
    print(`${name}-${n} (${person.sees}, ${person.kinds}): ${worked === true ? 'worked' : `DIDN’T WORK: ${worked}`}, thinks “${said?.managed ?? '?'}”, ease ${said?.ease ?? '?'}, ${steps.length} steps, $${(cost ?? 0).toFixed(2)}`)
    return life
  } finally {
    await Promise.all(Object.values(devices).map(device => device.close().catch(() => {})))
    world.stop()
  }
}

/** Takes `{"tool": …, …}` from standard input, a line for each step, and says where the picture is. */
const byHand = async ({take, person, goalText}) => {
  print(`${goalText}\n(${JSON.stringify(person)})\nOne step a line, such as {"tool":"look"} or {"tool":"tap",${person.sees === 'words' ? '"number":3' : '"x":200,"y":300'}}. Pictures are in ${out}.`)
  const {createInterface} = await import('node:readline')
  for await (const line of createInterface({input: process.stdin})) {
    try {
      const {tool, ...details} = JSON.parse(line)
      const content = await take(tool, details)
      print(content.map(({type, text}) => (type === 'text' ? text : '(a new picture)')).join('\n'), '\n—')
    } catch (error) {
      print(error.message)
    }
  }
}

const quoted = text => String(text ?? '').replaceAll('\n', ' ')
const isTrouble = text => text && !/^[“"]?(nothing|none|no surprise|n\/a)\b.{0,12}$/i.test(text.trim())
const reportOf = ({name, n, person, goalText, steps, said, worked, problems, ended}) => `
## ${name}-${n}: ${worked === true ? 'it worked' : 'it didn’t work'}${said ? `, says “${said.managed}”, ease ${said.ease}` : ', never finished'}

On the ${person.kinds.join(' and the ')}, by ${person.sees}, ${person.way}, used to ${person.past}. ${quoted(goalText)}
${worked === true ? '' : `\n**From outside:** ${quoted(worked)}\n`}${ended ? `\n**Ended:** ${quoted(ended)}\n` : ''}
${said ? `- Answer: ${quoted(said.answer)}\n- Hardest: ${quoted(said.hardest)}\n${[said.unclear ?? []].flat().map(each => `- Unclear: ${quoted(each)}`).join('\n')}` : ''}
${problems.length ? `- The browser logged: ${[...new Set(problems)].slice(0, 8).map(quoted).join(' | ')}\n` : ''}
${steps.map(({what, details, slips, surprise, expect, trouble, image}, i) => `${i + 1}. ${isTrouble(surprise) ? `**${quoted(surprise)}** ` : ''}${quoted(expect)} → \`${what}${Object.keys(details).length ? ` ${JSON.stringify(details)}` : ''}\`${slips ? ' (twice)' : ''}${trouble ? ` (${quoted(trouble)})` : ''}${image ? ` [${image}](${name}-${n}/${image})` : ''}`).join('\n')}
`

const photos = await drawPhotos(out)
const names = positionals.length ? positionals : Object.keys(GOALS)
if (values['by-hand']) {
  await live({name: names[0], n: Number(values.first), photos})
  process.exit(0)
}
const people = Array.from({length: Number(values.people)}, (_, i) => i + Number(values.first))
const wanted = people.flatMap(n => names.map(name => ({name, n, photos})))
const lifeOf = ({name, n}) => join(out, `${name}-${n}`, 'life.json')
// Whoever was done in this folder already doesn't have to do it again, after a round that was stopped.
const waiting = wanted.filter(who => !existsSync(lifeOf(who)))
const lives = wanted.filter(who => existsSync(lifeOf(who))).map(who => JSON.parse(readFileSync(lifeOf(who), 'utf8')))
await runCrowd(waiting.map(who => async () => {
  const life = await live(who).catch(error => print(`${who.name}-${who.n} couldn’t start: ${error.stack}`))
  if (life) lives.push(life)
  const inOrder = lives.toSorted((a, b) => names.indexOf(a.name) - names.indexOf(b.name) || a.n - b.n)
  writeFileSync(join(out, 'report.md'), `# Newcomers, ${new Date().toISOString().slice(0, 16)}\n\n| Goal | Worked | Thinks | Ease | Steps |\n|---|---|---|---|---|\n${inOrder.map(({name, n, worked, said, steps}) => `| ${name}-${n} | ${worked === true ? 'yes' : '**no**'} | ${said?.managed ?? '?'} | ${said?.ease ?? '?'} | ${steps.length} |`).join('\n')}\n${inOrder.map(reportOf).join('\n')}`)
}), {least: 1, most: Number(values['at-once'])})
print(`${lives.filter(({worked}) => worked === true).length} of ${lives.length} got what they wanted. ${join(out, 'report.md')}`)
process.exit(0)
