// @vitest-environment node
import {EventEmitter} from 'node:events'
import {expect, it} from 'vitest'
import {startRecording} from './browser/touched.mjs'

/** A page of which the browser says that this ran, one answer for each time it's asked. */
const record = async (answers, leave) => {
  const devtools = Object.assign(new EventEmitter(), {send: async method => (method === 'Profiler.takePreciseCoverage' ? {result: answers.length ? [{url: 'http://localhost:1/assets/app.js', functions: [{ranges: answers.shift().map(([startOffset, endOffset, count]) => ({startOffset, endOffset, count}))}]}] : []} : {})})
  const context = Object.assign(new EventEmitter(), {close: async () => {}, newCDPSession: async () => devtools, browser: () => Object.assign(new EventEmitter(), {newBrowserCDPSession: async () => devtools})})
  const recording = startRecording()
  recording.watch(context)
  const left = []
  const page = Object.fromEntries(['goto', 'reload', 'goBack', 'goForward', 'close'].map(name => [name, async where => left.push([name, where, answers.length])]))
  context.emit('page', page)
  await expect.poll(() => answers.length).toBe(leave ? answers.length : 0)
  await leave?.(page)
  return leave ? left : recording.read()
}

it('puts together what ran each time it asked', async () => {
  expect(await record([[[0, 100, 1], [20, 40, 0], [60, 80, 0]], [[0, 100, 2], [30, 70, 0]]])).toEqual({'/assets/app.js': {'0-100': [[30, 40], [60, 70]]}})
})

it('counts what a function runs after it waited, when it was called before the last time that it asked', async () => {
  expect(await record([[[0, 100, 1], [45, 100, 0]], [[0, 100, 0], [45, 90, 1], [50, 60, 0]]])).toEqual({'/assets/app.js': {'0-100': [[50, 60], [90, 100]]}})
})

it('leaves out what never ran', async () => {
  expect(await record([[[0, 100, 0]]])).toEqual({'/assets/app.js': {}})
})

it('asks once more before a test leaves a page, or what ran just before would be lost', async () => {
  const answers = [[[0, 10, 1]]]
  const left = await record(answers, async page => {
    await expect.poll(() => answers.length).toBe(0)
    for (const name of ['goto', 'reload', 'goBack', 'goForward', 'close']) {
      answers.push([[0, 10, 1]])
      await page[name]('there')
    }
  })
  expect(left).toEqual(['goto', 'reload', 'goBack', 'goForward', 'close'].map(name => [name, 'there', 0]))
})
