import './style.css'
import {STEPS} from './plan'
import {behindWords, doneAt, inBackground, lines, megabytes, newRun, type Run} from './report'
import type {Way} from './shrink'
import type {Asked, Told} from './worker'

const $ = <T extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as T
const [start, stop, bar, now, picked, before, after] = [$<HTMLButtonElement>('start'), $<HTMLButtonElement>('stop'), $<HTMLProgressElement>('bar'), $('now'), $('picked'), $<HTMLVideoElement>('before'), $<HTMLVideoElement>('after')]

// Kept on the device, because a browser that runs out of memory closes the page, and that's worth knowing too.
const RUNS = 'runs', UNFINISHED = 'unfinished'
const readRuns = (): string[] => JSON.parse(localStorage.getItem(RUNS) ?? '[]') as string[]
const showRuns = () => {
  const runs = readRuns()
  $('numbers').hidden = !runs.length
  $('text').textContent = [aboutBrowser(), ...runs].join('\n\n')
}
const addRun = (text: string) => {
  localStorage.setItem(RUNS, JSON.stringify([...readRuns(), text]))
  localStorage.removeItem(UNFINISHED)
  showRuns()
}
const aboutBrowser = () => {
  const {deviceMemory} = navigator as {deviceMemory?: number}
  return [
    `Browser: ${navigator.userAgent}`,
    `${navigator.hardwareConcurrency} processors, ${deviceMemory ? `about ${deviceMemory} GB of memory` : 'memory not told'}, screen ${screen.width}×${screen.height} at ${devicePixelRatio}, ${matchMedia('(display-mode: standalone)').matches ? 'as an app' : 'in a tab'}`,
    `Reads sound: ${typeof AudioDecoder !== 'undefined' ? 'yes' : 'no'}, writes sound: ${typeof AudioEncoder !== 'undefined' ? 'yes' : 'no'}`,
  ].join('\n')
}

for (const [i, {id, name, bitsPerSecond}] of STEPS.entries()) {
  const label = document.createElement('label')
  const input = Object.assign(document.createElement('input'), {type: 'radio', name: 'step', value: id, checked: i === 0})
  label.append(input, `${name} (${bitsPerSecond / 1e6} Mbit/s)`)
  $('steps').append(label)
}

let file: File | null = null
/** What's being worked on. */
let running: {run: Run, worker: Worker} | null = null
const showButtons = () => {
  start.hidden = !!running
  stop.hidden = bar.hidden = !running
  start.disabled = !file || !able
}

const able = typeof VideoEncoder !== 'undefined' && typeof VideoDecoder !== 'undefined'
if (!able) {
  $('cannot').hidden = false
  $('cannot').textContent = isSecureContext
    ? 'This browser can’t do it: it has no WebCodecs, which needs Chrome 94, Safari 16.4 or newer. Please say so, with the numbers below.'
    : 'This works only at an address that begins with https.'
  if (!readRuns().length) addRun('FAILED: the browser has no WebCodecs.')
}

const urls = new Map<HTMLMediaElement, string>()
const showVideo = (video: HTMLVideoElement, blob: Blob) => {
  URL.revokeObjectURL(urls.get(video) ?? '')
  urls.set(video, URL.createObjectURL(blob))
  video.src = urls.get(video)!
}

for (const id of ['photos', 'files']) {
  $(id).addEventListener('change', ({target}) => {
    const input = target as HTMLInputElement
    const [chosen] = input.files ?? []
    if (!chosen || running) return
    file = chosen
    picked.textContent = `${chosen.name}, ${megabytes(chosen.size)}`
    $('watch').hidden = true
    now.textContent = ''
    showButtons()
  })
}

type Memory = {measureUserAgentSpecificMemory?: () => Promise<{bytes: number}>, memory?: {usedJSHeapSize: number}}
const watchMemory = async (run: Run) => {
  const told = performance as Performance & Memory
  while (running?.run === run) {
    const bytes = told.measureUserAgentSpecificMemory && crossOriginIsolated
      ? (await told.measureUserAgentSpecificMemory().catch(() => null))?.bytes
      : told.memory?.usedJSHeapSize
    if (bytes && running?.run === run) run.memory = Math.max(run.memory ?? 0, bytes)
    await new Promise(resolve => setTimeout(resolve, 500))
  }
}

let lock: WakeLockSentinel | null = null
const keepScreenOn = async (run: Run) => {
  lock = await navigator.wakeLock?.request('screen').catch(() => null) ?? null
  run.screenKeptOn ||= !!lock
}

const doing = (run: Run) => (run.started === null ? 'looked at the original' : run.ended === null ? 'made the video smaller' : 'looked at the result, which was made')
/** What's told of a run if the browser closes the page now. */
const remember = (run: Run) => localStorage.setItem(UNFINISHED, lines({
  ...run, hidden: hiddenSince === null ? run.hidden : [...run.hidden, {from: hiddenSince, to: Date.now()}], ended: run.ended ?? Date.now(),
  failed: `The browser closed the page${hiddenSince !== null && Date.now() - hiddenSince > 1000 ? ' in the background' : ''} while it ${doing(run)}.`,
}).join('\n'))

let hiddenSince: number | null = null
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    hiddenSince ??= Date.now() // browsers can say so again when they close the page
    if (running) remember(running.run)
  }
  else {
    if (running && hiddenSince !== null) running.run.hidden.push({from: hiddenSince, to: Date.now()})
    hiddenSince = null
    if (running) void keepScreenOn(running.run) // the browser lets go of it in the background
  }
})

const finish = (run: Run, failed: string | null = null) => {
  if (running?.run !== run) return
  running.worker.terminate()
  running = null
  void lock?.release()
  if (hiddenSince !== null) run.hidden.push({from: hiddenSince, to: Date.now()})
  run.failed = failed
  run.ended ??= Date.now()
  addRun(lines(run).join('\n'))
  now.className = failed ? 'bad' : ''
  now.textContent = failed ? `It didn’t work: ${failed}` : `Done in ${((run.ended - run.started!) / 1000).toFixed(1)} s.`
  showButtons()
}

const QUIET_FOR = 15_000
const showProgress = (run: Run) => {
  if (running?.run !== run) return
  remember(run)
  if (run.started === null || run.ended !== null) return
  const done = doneAt(run.progress, Infinity)
  const quiet = Date.now() - Math.max(run.progress.at(-1)?.at ?? run.started, run.hidden.at(-1)?.to ?? 0)
  bar.value = done
  const behind = inBackground(run)
  now.textContent = `${Math.round(done * 100)} % after ${Math.round((Date.now() - run.started) / 1000)} s.`
    + (quiet > QUIET_FOR ? ` Nothing has happened for ${Math.round(quiet / 1000)} s. If that goes on, press Stop.` : '')
    + (behind ? ` In the background: ${behindWords(behind)}.` : '')
}

start.addEventListener('click', () => {
  if (!file || running) return
  const source = file
  const step = STEPS.find(({id}) => id === document.querySelector<HTMLInputElement>('[name=step]:checked')!.value)!
  const way = document.querySelector<HTMLInputElement>('[name=way]:checked')!.value as Way
  const run = newRun(step, way)
  const worker = new Worker(new URL('./worker.ts', import.meta.url), {type: 'module'})
  running = {run, worker}
  remember(run)
  for (const video of [before, after]) { // or they'd go on playing, and be measured too
    video.removeAttribute('src')
    video.load()
  }
  $('watch').hidden = true
  bar.value = 0
  now.className = ''
  now.textContent = 'Looking at the video…'
  showButtons()
  void keepScreenOn(run)
  void watchMemory(run)
  const clock = setInterval(() => (running?.run === run ? showProgress(run) : clearInterval(clock)), 500)

  const hear = (told: Told) => {
    switch (told.kind) {
      case 'original': return void Object.assign(run, {original: told.original, originalPlace: told.place})
      case 'started': return void (run.started = told.at)
      case 'progress': return void run.progress.push({at: told.at, done: told.done})
      case 'done':
        Object.assign(run, {ended: told.at, plan: told.plan, soundCopied: told.soundCopied})
        remember(run)
        now.textContent = 'Looking at the result…'
        showVideo(before, source)
        showVideo(after, told.blob)
        $<HTMLAnchorElement>('save').href = urls.get(after)!
        $('before-size').textContent = `Before: ${megabytes(source.size)}`
        $('after-size').textContent = `After: ${megabytes(told.blob.size)}`
        return
      case 'result':
        Object.assign(run, {result: told.result, resultPlace: told.place, hardware: told.hardware})
        $('watch').hidden = false
        return finish(run)
      case 'failed':
        run.ended ??= told.at
        return finish(run, told.why)
    }
  }
  worker.addEventListener('message', ({data}: MessageEvent<Told>) => running?.run === run && hear(data))
  worker.addEventListener('error', ({message}) => finish(run, message || 'The browser stopped the work.'))
  worker.postMessage({file: source, step, way} satisfies Asked)
})

stop.addEventListener('click', () => running && finish(running.run, 'It was stopped.'))

$('both').addEventListener('click', () => {
  for (const video of [before, after]) {
    video.currentTime = 0
    video.muted = video === before // or everything would be heard twice
    void video.play().catch(() => {}) // some browsers can't show the original
  }
})

$('copy').addEventListener('click', async () => {
  const text = $('text').textContent ?? ''
  const copied = await navigator.clipboard?.writeText(text).then(() => true, () => false)
  $('copied').textContent = copied ? 'Copied. Now paste it into the chat.' : 'This browser doesn’t let the page copy. Please select the text below.'
})
$('clear').addEventListener('click', () => {
  localStorage.removeItem(RUNS)
  $('copied').textContent = ''
  showRuns()
})

const unfinished = localStorage.getItem(UNFINISHED)
if (unfinished) addRun(unfinished)
showRuns()
showButtons()
