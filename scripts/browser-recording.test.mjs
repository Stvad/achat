// @vitest-environment node
import {EventEmitter} from 'node:events'
import {expect, it} from 'vitest'
import {startRecording} from './browser/touched.mjs'

/** As V8 says it: with a range for each branch, or only that the function ran. */
const functionOf = ranges => ({isBlockCoverage: ranges !== RAN, ranges: ranges.map(([startOffset, endOffset, count]) => ({startOffset, endOffset, count}))})
const RAN = [[0, 100, 1]]

/** A page of which the browser says that this ran, one answer for each time it's asked. */
const record = async (answers, leave) => {
  const devtools = Object.assign(new EventEmitter(), {send: async method => (method === 'Profiler.takePreciseCoverage' ? {result: answers.length ? [{url: 'http://localhost:1/assets/app.js', functions: [functionOf(answers.shift())]}] : []} : {result: []})})
  const context = Object.assign(new EventEmitter(), {close: async () => {}, newCDPSession: async () => devtools, browser: () => Object.assign(new EventEmitter(), {newBrowserCDPSession: async () => devtools})})
  const recording = startRecording()
  recording.watch(context)
  const left = []
  const page = Object.fromEntries(['goto', 'reload', 'goBack', 'goForward', 'close'].map(name => [name, async where => left.push([name, where, answers.length])]))
  context.emit('page', page)
  await expect.poll(() => answers.length).toBe(leave ? answers.length : 0)
  await leave?.(page)
  const {ran, problem} = await recording.read()
  expect(problem).toBeNull()
  return leave ? left : ran
}

it('puts together what ran each time it asked', async () => {
  expect(await record([[[0, 100, 1], [20, 40, 0], [60, 80, 0]], [[0, 100, 2], [30, 70, 0]]])).toEqual({'/assets/app.js': {'0-100': {idle: [[30, 40], [60, 70]]}}})
})

it('counts what a function runs after it waited, when it was called before the last time that it asked', async () => {
  expect(await record([[[0, 100, 1], [45, 100, 0]], [[0, 100, 0], [45, 90, 1], [50, 60, 0]]])).toEqual({'/assets/app.js': {'0-100': {idle: [[50, 60], [90, 100]]}}})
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

it('doesn’t take “it ran” for “all of its branches ran”', async () => {
  expect(await record([RAN])).toEqual({'/assets/app.js': {'0-100': {idle: null, unsure: true}}})
  expect(await record([[[0, 100, 1], [20, 40, 0]], RAN])).toEqual({'/assets/app.js': {'0-100': {idle: [[20, 40]], unsure: true}}})
  expect(await record([RAN, [[0, 100, 1], [20, 40, 0]]])).toEqual({'/assets/app.js': {'0-100': {idle: [[20, 40]], unsure: true}}})
})

it('loads nothing before the browser counts, and lets a worker begin only then, also one that isn’t recorded', async () => {
  const done = []
  const devtools = Object.assign(new EventEmitter(), {send: async (method, {sessionId, message} = {}) => {
    await new Promise(setImmediate) // as a browser, which never answers at once
    const said = message && JSON.parse(message)
    done.push(said ? `${sessionId}: ${said.method}` : method)
    if (said) devtools.emit('Target.receivedMessageFromTarget', {message: JSON.stringify({id: said.id, ...(sessionId === 'broken' && said.method === 'Profiler.enable' ? {error: {message: 'no'}} : {result: {result: []}})})})
    return {result: []}
  }})
  const context = Object.assign(new EventEmitter(), {close: async () => {}, newCDPSession: async () => devtools, browser: () => Object.assign(new EventEmitter(), {newBrowserCDPSession: async () => Object.assign(new EventEmitter(), {send: async () => ({result: []})})})})
  const recording = startRecording()
  recording.watch(context)
  const page = Object.fromEntries(['goto', 'reload', 'goBack', 'goForward', 'close'].map(name => [name, async () => done.push(name)]))
  context.emit('page', page)
  await page.goto()
  expect(done.indexOf('Profiler.startPreciseCoverage')).toBeGreaterThan(-1)
  expect(done.indexOf('Profiler.startPreciseCoverage')).toBeLessThan(done.indexOf('goto'))
  for (const [sessionId, type] of [['engine', 'worker'], ['broken', 'worker'], ['else', 'iframe']]) devtools.emit('Target.attachedToTarget', {sessionId, targetInfo: {type}})
  await expect.poll(() => done.filter(one => one.endsWith('runIfWaitingForDebugger')).length).toBe(3)
  const ofEngine = done.filter(one => one.startsWith('engine: '))
  expect(ofEngine.slice(0, 4)).toEqual(['engine: Profiler.enable', 'engine: Profiler.getBestEffortCoverage', 'engine: Profiler.startPreciseCoverage', 'engine: Runtime.runIfWaitingForDebugger'])
  expect((await recording.read()).problem).toBeNull()
})

/** A browser that answers as `answer` says, by method. */
const browserThat = answer => {
  const newSession = () => Object.assign(new EventEmitter(), {send: async (method, params) => (await answer(method, params)) ?? {result: []}})
  const [ofPage, ofBrowser] = [newSession(), newSession()]
  const context = Object.assign(new EventEmitter(), {close: async () => {}, newCDPSession: async () => ofPage, browser: () => Object.assign(new EventEmitter(), {newBrowserCDPSession: async () => ofBrowser})})
  const page = {...Object.fromEntries(['goto', 'reload', 'goBack', 'goForward', 'close'].map(name => [name, async () => {}])), isClosed: () => false}
  return {context, page, ofPage, ofBrowser}
}

it('says so if it couldn’t begin, or the rest would look as if that’s all there is', async () => {
  const {context, page} = browserThat(method => { if (method === 'Profiler.startPreciseCoverage') throw new Error('no') })
  const recording = startRecording()
  recording.watch(context)
  context.emit('page', page)
  expect(await recording.read()).toEqual({ran: {}, problem: 'no'})
})

it.each([['blob:http://localhost:1/a-pdf', null], ['about:blank', null], ['http://localhost:1/#/room/x', 'closed']])('a page with %s that was closed before it could begin: %s', async (address, problem) => {
  const {context, page} = browserThat(method => { if (method === 'Profiler.enable') throw new Error('closed') })
  const recording = startRecording()
  recording.watch(context)
  context.emit('page', {...page, isClosed: () => true, url: () => address})
  expect((await recording.read()).problem).toBe(problem)
})

it('follows a service worker by itself and not with the page, and asks what it did before that', async () => {
  const asked = []
  const {context, page, ofBrowser} = browserThat((method, params) => {
    asked.push([method, params])
    if (method !== 'Target.sendMessageToTarget') return
    const {id, method: inner} = JSON.parse(params.message)
    const ranges = [{startOffset: 0, endOffset: 9, count: 1}]
    const result = inner === 'Profiler.getBestEffortCoverage' ? {result: [{url: 'http://localhost:1/sw.js', functions: [{isBlockCoverage: false, ranges}]}]} : {result: []}
    ofBrowser.emit('Target.receivedMessageFromTarget', {message: JSON.stringify({id, result})})
  })
  const recording = startRecording()
  recording.watch(context)
  context.emit('page', page)
  await page.goto()
  expect(asked.find(([method]) => method === 'Target.setAutoAttach')[1].filter[0]).toEqual({type: 'service_worker', exclude: true})
  ofBrowser.emit('Target.targetCreated', {targetInfo: {type: 'service_worker', targetId: 't'}})
  ofBrowser.emit('Target.targetCreated', {targetInfo: {type: 'page', targetId: 'p'}})
  expect(asked.filter(([method]) => method === 'Target.attachToTarget').map(([, {targetId}]) => targetId)).toEqual(['t'])
  ofBrowser.emit('Target.attachedToTarget', {sessionId: 's', targetInfo: {type: 'service_worker'}})
  await expect.poll(async () => (await recording.read()).ran).toEqual({'/sw.js': {'0-9': {idle: null, unsure: true}}})
})
