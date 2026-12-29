#!/usr/bin/env node
// Shrinks the videos of videos.mjs on the built page, in Chromium or WebKit without a window, and compares each result
// with its original:   node check/check.mjs <folder> <chromium|webkit> [--step 720-low] [--way encoder|library] [video]...
// Leaves the results beside them. Prints what the page says, and the last line is PASS or FAIL.
import {execFile} from 'node:child_process'
import {mkdirSync, readdirSync, readFileSync} from 'node:fs'
import {join} from 'node:path'
import {fileURLToPath} from 'node:url'
import {parseArgs, promisify} from 'node:util'
import * as playwright from 'playwright'
import {serve} from './serve.mjs'

const {values: {step, way}, positionals: [folder, browserName, ...only]} = parseArgs({allowPositionals: true, options: {step: {type: 'string', default: '720-low'}, way: {type: 'string', default: 'encoder'}}})
const results = join(folder, 'results')
mkdirSync(results, {recursive: true})
const run = async (command, ...args) => (await promisify(execFile)(command, args, {encoding: 'buffer', maxBuffer: 2 ** 28})).stdout

/** Undoes how the picture is turned, so that the squares are along the top again. */
const TURN_BACK = {'iphone-hdr.mov': 'transpose=cclock,', 'variable-android.mp4': 'transpose=clock,', 'hevc-60-turned.mov': 'hflip,vflip,'}
/** Of a long one, only the last seconds. */
const FROM = {'ten-minutes.mp4': 580}

const picturesOf = async (file, name) => {
  const from = FROM[name] ? ['-ss', String(FROM[name])] : []
  const [times, squares] = await Promise.all([
    run('ffprobe', '-v', 'error', '-select_streams', 'v', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', file),
    run('ffmpeg', '-v', 'error', ...from, '-i', file, '-an', '-fps_mode', 'passthrough', '-vf', `${TURN_BACK[name] ?? ''}crop=iw:ih/16:0:ih/32,scale=10:1:flags=area,format=gray`, '-f', 'rawvideo', '-'),
  ])
  const at = times.toString().split('\n').map(parseFloat).filter(Number.isFinite).sort((a, b) => a - b).filter(t => t >= (FROM[name] ?? 0) - 0.0005)
  const numbers = Array.from({length: squares.length / 10}, (_, i) => squares.subarray(i * 10, i * 10 + 10).reduce((sum, light, bit) => sum + (light > 110 ? 2 ** bit : 0), 0))
  if (at.length !== numbers.length) throw new Error(`${file}: ${at.length} times, ${numbers.length} pictures`)
  return numbers.map((number, i) => ({number, at: at[i]}))
}

const beepsOf = async (file, name) => {
  const from = FROM[name] ?? 0
  const {stderr} = await promisify(execFile)('ffmpeg', ['-hide_banner', ...from ? ['-ss', String(from)] : [], '-i', file, '-vn', '-af', 'silencedetect=n=-25dB:d=0.2', '-f', 'null', '-'], {maxBuffer: 2 ** 26}).catch(() => ({stderr: ''}))
  // Each beep is where silence ends and begins again. The last silence ends with the file.
  return [...stderr.slice(0, stderr.lastIndexOf('silence_start')).matchAll(/silence_end: ([\d.]+)/g)].map(([, at]) => from + Number(at))
}

const compare = async (original, result, name) => {
  const [before, after, beepsBefore, beepsAfter, tags, bytes] = await Promise.all([
    picturesOf(original, name), picturesOf(result, name), beepsOf(original, name), beepsOf(result, name),
    run('ffprobe', '-v', 'error', '-show_streams', '-show_format', result), readFileSync(result, 'latin1'),
  ])
  const known = Map.groupBy(before, ({number}) => number)
  const off = after.map(({number, at}) => Math.min(...(known.get(number) ?? []).map(each => Math.abs(each.at - at)), Infinity))
  const worst = Math.max(...off)
  const beepsOff = beepsBefore.map((at, i) => Math.abs(at - (beepsAfter[i] ?? Infinity)))
  const says = tags.toString()
  const problems = [
    worst > 1 / 30 + 0.001 && `a picture is ${(worst * 1000).toFixed(0)} ms off (${off.filter(each => each > 1 / 30 + 0.001).length} are)`,
    after.length < Math.min(before.length, (before.at(-1).at - before[0].at) * 29) - 1 && `${before.length} pictures became ${after.length}`,
    beepsBefore.length !== beepsAfter.length && `${beepsBefore.length} beeps became ${beepsAfter.length}`,
    Math.max(0, ...beepsOff) > 0.005 && `a beep is ${(Math.max(...beepsOff) * 1000).toFixed(0)} ms off`,
    /10\.1234|020\.5678/.test(bytes + says) && 'the place is in the result',
    /mebx|loci|\xa9xyz/.test(says) && 'a track or tag for the place is in the result',
  ].filter(Boolean)
  console.log(`  ${after.length} of ${before.length} pictures, at most ${(worst * 1000).toFixed(1)} ms off; ${beepsAfter.length} of ${beepsBefore.length} beeps, at most ${(Math.max(0, ...beepsOff) * 1000).toFixed(1)} ms off`)
  return problems
}

const server = await serve(fileURLToPath(new URL('../dist/', import.meta.url)))
const browser = await playwright[browserName].launch(browserName === 'chromium' ? {channel: 'chromium'} : {})
let failed = false
try {
  const page = await browser.newPage({acceptDownloads: true})
  page.on('console', message => message.type() === 'error' && console.log(`  console: ${message.text()}`))
  await page.goto(server.url)
  for (const name of only.length ? only : readdirSync(folder).filter(each => /\.(mov|mp4)$/.test(each) && each !== 'ten-minutes.mp4')) {
    await page.locator('#files').setInputFiles(join(folder, name))
    await page.locator(`[value="${step}"]`).check()
    await page.locator(`[value="${way}"]`).check()
    await page.locator('#start').click()
    await page.locator('#stop').waitFor({state: 'hidden', timeout: 540_000})
    const text = (await page.locator('#text').textContent()).split('\n\n').at(-1)
    console.log(`\n${browserName}, ${name}\n  ${text.replaceAll('\n', '\n  ')}`)
    let problems = ['the page says that it failed']
    if (await page.locator('#watch').isVisible()) {
      const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#save').click()])
      const result = join(results, `${browserName}-${step}-${way}-${name.replace(/\.\w+$/, '')}.mp4`)
      await download.saveAs(result)
      problems = await compare(join(folder, name), result, name)
    }
    failed ||= problems.length > 0
    console.log(problems.length ? `  PROBLEM: ${problems.join('; ')}` : '  fine')
  }
} finally {
  await browser.close()
  server.stop()
}
console.log(failed ? 'FAIL' : 'PASS')
process.exitCode = failed ? 1 : 0
