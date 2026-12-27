import {RuleTester} from 'eslint'
import {describe, it} from 'vitest'
import plugin from '../eslint-rules/no-waiting.js'

RuleTester.describe = describe
RuleTester.it = it
const tester = new RuleTester({languageOptions: {ecmaVersion: 'latest', sourceType: 'module'}})

const PAUSE = 'await new Promise(resolve => setTimeout(resolve, 300))'
const FAKE = 'vi.useFakeTimers()'
const inTest = (...lines) => `it('x', async () => { ${lines.join('; ')} })`
const allowed = code => ({code})
const reported = code => ({code, errors: [{messageId: 'waits'}]})

tester.run('no-waiting', plugin.rules['no-waiting'], {
  valid: [
    // Takes no time, or waits for an outcome.
    inTest('await new Promise(resolve => setTimeout(resolve))'),
    inTest('await new Promise(resolve => setTimeout(resolve, 0))'),
    `import {setImmediate, setTimeout as sleep} from 'node:timers/promises'; ${inTest('await setImmediate()', 'await sleep(0)')}`,
    inTest(`while (!isDone()) ${PAUSE}`),
    inTest(`do { ${PAUSE} } while (!isDone())`),
    // A limit, or something that happens later.
    inTest('await Promise.race([answer, new Promise(resolve => setTimeout(resolve, 5000))])'),
    inTest('setTimeout(answer, 1000)', 'await answered'),
    // Time that the test lets pass.
    inTest(FAKE, PAUSE),
    inTest(`vi.useFakeTimers({toFake: ['Date', 'setTimeout']})`, PAUSE),
    inTest(`vi.stubGlobal('setTimeout', run)`, PAUSE),
    `beforeEach(() => void ${FAKE}); ${inTest(PAUSE)}`,
    `describe('a', () => { beforeEach(() => { ${FAKE} }); ${inTest(PAUSE)} })`,
    `const start = () => { ${FAKE} }; ${inTest('start()', PAUSE)}`,
    `const setTimeout = act => queue.push(act); ${inTest(PAUSE)}`,
  ].map(allowed),
  invalid: [
    inTest(PAUSE),
    inTest('await act(() => new Promise(resolve => setTimeout(resolve, ms)))'),
    inTest('await new Promise(resolve => window.setTimeout(resolve, 300))'),
    inTest('await page.waitForTimeout(500)'),
    `import {setTimeout as sleep} from 'node:timers/promises'; ${inTest('await sleep(500)')}`,
    `it.each([1, 2])('x', async () => { ${PAUSE} })`,
    `const pause = async () => { ${PAUSE} }; ${inTest('await pause()')}`,
    // It goes on however it went.
    inTest(`for (let i = 0; i < 3; i++) ${PAUSE}`),
    inTest(`while (true) ${PAUSE}`),
    inTest(`while (!isDone()) await look(async () => { ${PAUSE} })`),
    // Not the timers that it uses, or those of another test.
    inTest(`vi.useFakeTimers({toFake: ['setInterval']})`, PAUSE),
    `${inTest(FAKE)}; ${inTest(PAUSE)}`,
    `const pause = async () => { ${PAUSE} }; ${inTest(FAKE, 'await pause()')}; ${inTest('await pause()')}`,
    `describe('a', () => { beforeEach(() => { ${FAKE} }) }); ${inTest(PAUSE)}`,
  ].map(reported),
})
